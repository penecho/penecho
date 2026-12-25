// An Ask on the Line at once, saved behind it.
// ---------- On the line at once, written behind it ----------
// What you add is on its line the moment you press Enter, and the box is free for the next thing. The folder is written behind it,
// one save after another in the order you pressed, and a new line takes the name the server gives it. A save that fails puts your
// words back in the box. Until the server's own state has it, each new thing is kept here and put back into every state that arrives.
const SAVING = [], SAVED = new Map(), SAVING_RUN = Date.now().toString(36);
let savingSeq = 0, savingQueue = Promise.resolve();
const isSaving = id => String(id || '').startsWith('saving-');
const savingId = () => `saving-${SAVING_RUN}-${++savingSeq}`;
const savedId = id => SAVED.get(id) || id;
const savingNow = () => SAVING.some(e => !e.saved);
const pad2 = n => String(n).padStart(2, '0');
const nowWhen = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
// As the server names a line from its first words. The name it gives takes over when it answers.
function guessTitle(text, files = []) {
  const first = String(text).split('\n').map(x => x.trim().replace(/!?\[[^\]]*\]\([^)]*\)/g, ' ').replace(/^#+\s+/, '').replace(/^>\s*/, '').replace(/^([-*+]|\d+[.)])\s+/, '').replace(/^\/\w+\s*/, '').replace(/^(please|can you|could you)\s+/i, '').replace(/\*\*|__|`/g, '').trim()).find(x => /\p{L}/u.test(x)) || '';
  const sentence = first.split(/(?<=[.!?])\s+|(?<=[。！？])/)[0].replace(/[.!?。！？]+$/, '') || first;
  const max = 120, cut = sentence.length > max ? sentence.slice(0, max - 2) : '', byWord = cut ? cut.replace(/\s+\S*$/, '') : '';
  const said = cut ? `${byWord.length >= Math.floor(max / 2) ? byWord : cut.trimEnd()}…` : sentence;
  return said ? said[0].toUpperCase() + said.slice(1) : files[0]?.name || 'New task';
}
// The Challengers, Skills and Workflow a box held, as a send carries them (challengers.js, skills.js).
const challengersSent = took => ({
  ...(took?.mapTargets?.length ? { mapTargets:took.mapTargets } : {}),
  ...(typeof challengersBody === 'function' ? challengersBody(took?.challengers) : {}),
  ...(typeof skillsBody === 'function' ? skillsBody(took?.skills) : {}),
  ...(typeof took?.workflows === 'boolean'
    ? { workflows:took.workflows, workflow:took.workflows ? (took.workflow || '') : '' }
    : (took?.workflow ? { workflow:took.workflow } : {})),
});
// What the box currently holds, without clearing it.
function boxSnapshot(key) {
  const c = comp(key), helpers = lineBoxHelpers(key, c);
  const p = typeof project === 'function' ? project() : null;
  const l = p && c.flags?.topic ? lineById(p, c.flags.topic) : null;
  const live = $$('.composer').find(x => x.dataset.comp === key);
  const inCanvasSidebar = typeof EMBED !== 'undefined' && Boolean(EMBED && !EMBED.rail);
  const wfPickable = typeof workflowsPickable === 'function' ? workflowsPickable(live, c) : (typeof WF !== 'undefined' && WF.rules ? WF.rules.enabled !== false : true);
  const wfOn = inCanvasSidebar ? false
    : !l && typeof c.flags.workflows === 'boolean' ? c.flags.workflows
    : typeof wfLineEnabled === 'function' ? wfLineEnabled(p, l)
    : typeof WF !== 'undefined' && WF.rules ? WF.rules.enabled !== false : true;
  const pickedWf = wfPickable ? String(c.flags.workflow || '').trim() : '';
  return { ...(c.flags.mapTargets?.length ? { mapTargets:[...c.flags.mapTargets], mapProject:c.flags.mapProject } : {}), text:c.text, files:[...c.files], refers:[...(c.refers || [])], make:c.flags.make || null, challengers:helpers.challengers, skills:helpers.skills, ...(inCanvasSidebar ? { workflow:pickedWf } : { workflows:wfOn, workflow:wfOn ? pickedWf : '' }), prefer:c.flags.prefer, preferVersion:c.preferVersion };
}
// What the box held, and the box empty again for the next thing.
function takeBox(key) {
  const c = comp(key), live = $$('.composer').find(x => x.dataset.comp === key), took = boxSnapshot(key);
  c.text = ''; c.files = []; c.refers = []; c.flags = { ...c.defaults }; c.cmd = null; c.panel = null; delete c.auto; delete c.caret; delete c.suggestDismissed; delete c.suggestState; delete c.lineAuto;
  if (typeof dismissToast === 'function') dismissToast(`lb-clear:${key}`);
  if (live) { $('.cmp-input', live).value = ''; syncComposer(live); }
  return took;
}
// A save that failed: what you wrote goes back in front of anything typed since, after anything put back before it.
function backInBox(key, took) {
  const c = comp(key), back = c.back && c.text.startsWith(c.back) ? c.back : '', since = c.text.slice(back.length).trim();
  c.back = [back.trim(), took.text.trim()].filter(Boolean).join('\n\n');
  c.text = [c.back, since].filter(Boolean).join('\n\n'); c.files = [...c.files.filter(f => !took.files.includes(f)), ...took.files]; c.refers = [...took.refers, ...(c.refers || [])];
  delete c.caret;
  if (took.prefer && !c.flags.prefer && took.preferVersion === c.preferVersion) c.flags.prefer = took.prefer;
  if (took.make && !c.flags.make) c.flags.make = took.make;
  if (took.challengers?.length && !c.flags.challengers) c.flags.challengers = took.challengers;
  if (took.mapTargets?.length && !c.flags.mapTargets && c.project === took.mapProject) Object.assign(c.flags, { mapTargets:took.mapTargets, mapProject:took.mapProject });
  if (took.skills?.length && !c.flags.skills) c.flags.skills = took.skills;
  if (took.workflow && !c.flags.workflow) c.flags.workflow = took.workflow;
  if (typeof took.workflows === 'boolean' && typeof c.flags.workflows !== 'boolean') c.flags.workflows = took.workflows;
  const live = $$('.composer').find(x => x.dataset.comp === key);
  if (live) { $('.cmp-input', live).value = c.text; syncComposer(live); }
}
function savingStation(kind, text, took, sent) {
  const when = nowWhen(), names = took.files.map(f => f.name).join(', ');
  return { id:savingId(), index:0, kind, label:KIND[kind]?.label || 'Note', canvas:'', held:null, state:kind === 'note' || sent ? 'done' : 'todo', off:'', asked:false, unsent:kind === 'ask' && !sent, canFinishUnsent:false, finishedAsk:false, reviewed:false,
    agent:'you', took:'', when, via:kind === 'ask' && !sent ? 'Not sent' : '', text:text || (kind === 'ask' ? 'See the picture.' : names), out:'', wait:false, refers:took.refers.filter(r => !r.schedule).map(r => ({ label:r.label, words:r.words, step:r.step })), make:kind === 'ask' ? took.make || null : null, challengers:kind === 'ask' ? (took.challengers || []).map(x => x.name) : [], skills:kind === 'ask' ? (took.skills || []).map(x => x.name) : [],
    workflowPick:kind === 'ask' ? took.workflow || '' : '',
    // Presentation only: keep the final attachment space while uploads and the state refresh run behind the page.
    pendingFiles:took.files.map(f => ({ name:f.name, image:/^image\//.test(f.type || '') || /\.(png|jpe?g|gif|webp|svg)$/i.test(f.name), url:f.url || '' })),
    files:[], pictures:[], detail:'', diff:null, now:'', why:'' };
}
function savingLine(p, station, took, status, offMain = false, { branch = '', newBranchFrom = '' } = {}) {
  const id = savingId(), at = Date.now(), ask = station.kind === 'ask';
  return { readRevision:'', createdAt:at, updatedAt:at, lastActivityAt:at, pinned:false, id, slug:id, code:'', title:guessTitle(station.text, took.files), parent:'', parts:[], partList:[], mergedInto:'', mergedFrom:[], titleBy:'',
    topicHash:'', area:'Work', priority:2, labels:['Work'], agent:'', branch, noBranch:!branch, offMain, base:'', newBranchFrom, commit:'', combined:'', mergeInto:'', mergeOf:'', landed:false, closed:false, archived:false,
    queued:status === 'not-started', status, statusAt:at, asking:null, diff:null, running:false, runAgent:'', runStarted:0, workdir:'', folder:p.docsPath || '', activitySeq:0, started:station.when, source:'', elsewhere:false, ...(ask && typeof took.workflows === 'boolean' ? { workflows:took.workflows } : {}),
    conversation:null, conversations:{}, ask:{ text:ask ? station.text : '', when:station.when, who:'you', via:station.via, files:[], later:[] }, stations:[], questions:[], decided:[], handoffs:[], result:{ text:'', files:[] }, pictures:[], topicPath:'', landedAt:'', arrow:'', removed:[] };
}
// A station goes before the line's Finished stop, as the server writes it.
function putStation(l, s) {
  const at = l.stations.findIndex(x => x.finished);
  l.stations.splice(at < 0 ? l.stations.length : at, 0, s);
  l.stations.forEach((x, i) => { x.index = i; });
  l.updatedAt = l.lastActivityAt = Math.max(l.updatedAt || 0, Date.now());
}
function canShowOptimisticChoosing(l, { workflow = '', workflows, canvas = false } = {}) {
  if (canvas || (typeof EMBED !== 'undefined' && EMBED && !EMBED.rail)) return false;
  if (workflows === false || l?.workflows === false || l?.parent) return false;
  if (typeof wfPref === 'function' ? !wfPref('enabled') : (typeof WF !== 'undefined' && WF?.rules && WF.rules.enabled === false)) return false;
  if (String(workflow || '').trim()) return false;
  if (l?.workflow && ['running', 'waiting'].includes(l.workflow.state)) return false;
  return true;
}
// On the page now: on the line you are on, or as the first thing on a new line, which opens.
// A new line chosen Off main stands there from the first moment.
function showAtOnce(p, { kind, text, took, here = null, sent = false, status = '', offMain = false, branch = '', newBranchFrom = '', open = true, orchestrator = false, orchestrate = false, agent = '', work = false, fromQuickStart = false, noProject = false, requestId = '' }) {
  const station = savingStation(kind, text, took, sent), e = { project:p.id, station, line:null, lineId:here?.id || '', at:Date.now(), fromQuickStart:Boolean(fromQuickStart), noProject:Boolean(noProject), requestId:requestId || '', extraStations:[], priorStationIds:here ? new Set((here.stations || []).map(s => s.id)) : null };
  // Mark finished & reviewed shows with the rest of the card, as the server will say (not on an archived line); a click before the save lands waits for it (whenSaved).
  station.canFinishUnsent = station.unsent && !['closed', 'landed'].includes(here?.status);
  if (orchestrate) station.orchestrate = true;
  if (here) {
    putStation(here, station);
    if (sent && !station.unsent && !here.running && (here.starting || here.status === 'working') && canShowOptimisticChoosing(here, { workflow:took?.workflow, workflows:took?.workflows, canvas:Boolean(station.canvas) })) {
      const autoStart = Boolean(orchestrate || (typeof isOrchLine === 'function' && isOrchLine(here)));
      here.workflowChoosing = { workId:'', askId:station.id, ...(autoStart ? { reader:'' } : {}) };
    }
    SAVING.push(e);
    if (S.cur === p.id && S.route.view === 'line' && S.route.line === here.id) { refreshAfterChange(); scrollToItem(station.id, { revealDraft:station.unsent, toBottom:true }); }
    return e;
  }
  const l = savingLine(p, station, took, status || (kind === 'ask' ? 'waiting' : 'notes'), offMain, { branch, newBranchFrom });
  if (orchestrator) l.orchestratorRef = l.id;
  if (requestId) l.orchestratorRequest = requestId;
  putStation(l, station);
  if (work) {
    const at = Date.now();
    const work1 = { id:'work-1', index:1, kind:'work', label:'Work 1', canvas:'', held:null, state:'active', off:'', asked:false, unsent:false,
      canFinishUnsent:false, finishedAsk:false, reviewed:false, toReview:false, isTodo:false, agent:agent || '', took:'', when:station.when, via:'',
      text:'', out:'', wait:false, refers:[], make:null, files:[], pictures:[], detail:'', diff:null, now:'Starting…', why:'', finished:false };
    putStation(l, work1);
    Object.assign(l, { running:true, agent:agent || '', runAgent:agent || '', runStarted:at, status:'working', statusAt:at, queued:false });
    if (canShowOptimisticChoosing(l, { workflow:took?.workflow, workflows:took?.workflows })) {
      l.workflowChoosing = { workId:work1.id, ...(agent ? {} : { reader:'' }) };
    }
    e.extraStations.push(work1);
  } else if (sent && !station.unsent && l.status === 'working' && canShowOptimisticChoosing(l, { workflow:took?.workflow, workflows:took?.workflows })) {
    l.workflowChoosing = { workId:'', askId:station.id, ...(agent ? {} : { reader:'' }) };
  }
  if (typeof withFinishedStop === 'function') withFinishedStop(l);
  if (typeof settleEnd === 'function') settleEnd(l);
  e.line = l; e.lineId = l.id;
  p.lines = [l, ...p.lines];
  SAVING.push(e);
  if (open) {
    if (S.route?.view === 'newline' && $('#qsRoot')) S.qsLaunch = { projectId:p.id, line:l.id, at:Date.now() };
    go({ view:'line', line:l.id });
  }
  return e;
}
// Recognize a server twin that arrived via a racing poll before settleSaving() ran.
function findRacingServerTwin(l, e) {
  if (!l || !e || e.saved || !e.priorStationIds) return null;
  const plain = text => String(typeof askOnly === 'function' ? askOnly(text) : (text || '')).trim();
  const wantText = plain(e.station.text);
  const wantFiles = (e.station.pendingFiles || []).length;
  return (l.stations || []).find(s =>
    s !== e.station
    && !e.priorStationIds.has(s.id)
    && !isSaving(s.id)
    && s.kind === e.station.kind
    && Boolean(s.unsent) === Boolean(e.station.unsent)
    && (s.files || []).length === wantFiles
    && (plain(s.text) === wantText || (!wantText && plain(s.text) === 'See the picture.'))
  ) || null;
}
function extraStationsSettled(e, line) {
  if (!e?.extraStations?.length) return true;
  if (e.extraStations.every(ex => stationById(line, ex.id))) return true;
  // A new Line whose workflow fast-passed Step 1 (replacing work-1 with work-2) already has server-owned work/workflow state.
  return Boolean(e.line && (line.workflow || (line.stations || []).some(s => s && !isSaving(s.id) && s.kind !== 'ask' && s.kind !== 'note')));
}
// Settle any already-saved optimistic entries for a single Line returned by /open so the Line page can flip immediately without waiting for /state.
function settleSavedLine(p, line) {
  if (!p || !line?.id) return false;
  let landed = false;
  for (const e of [...SAVING]) {
    if (e.project !== p.id || !e.saved || e.lineId !== line.id) continue;
    const hasStep = !e.saved.step || Boolean(stationById(line, e.saved.step));
    const hasExtra = extraStationsSettled(e, line);
    if (!hasStep || !hasExtra) continue;
    const landedStep = e.saved.step ? stationById(line, e.saved.step) : (line.stations || []).find(s => s !== e.station && s.kind === e.station.kind);
    if (landedStep && landedStep !== e.station) rememberStationImagePreviews(p, e.station, landedStep);
    if (typeof HOSTED !== 'undefined' && HOSTED?.shared) {
      for (const file of e.station.pendingFiles || []) if (file.url?.startsWith('blob:') && !isSentImagePreviewRetained(file.url)) URL.revokeObjectURL(file.url);
    }
    const idx = SAVING.indexOf(e);
    if (idx >= 0) SAVING.splice(idx, 1);
    landed = true;
  }
  return landed;
}
// Every state that arrives, until it holds what was saved: lines and nodes still on their way are put back, so a poll never takes them off the page.
function keepSaving(p) {
  let landed = false;
  for (const e of [...SAVING]) {
    if (e.project !== p.id) continue;
    const l = allLines(p).find(x => x.id === e.lineId);
    const hasExtra = !e.extraStations?.length || (l && extraStationsSettled(e, l));
    // The server's own state holds it now, or it has been answered for long enough that the file must have been changed since.
    if (e.saved && l && (e.saved.step ? stationById(l, e.saved.step) : true) && hasExtra || (e.saved && Date.now() - e.saved.at > 20000)) {
      const landedStep = l && e.saved?.step ? stationById(l, e.saved.step) : (l && (l.stations || []).find(s => s !== e.station && s.kind === e.station.kind));
      if (landedStep && landedStep !== e.station) rememberStationImagePreviews(p, e.station, landedStep);
      if (typeof HOSTED !== 'undefined' && HOSTED?.shared) {
        for (const file of e.station.pendingFiles || []) if (file.url?.startsWith('blob:') && !isSentImagePreviewRetained(file.url)) URL.revokeObjectURL(file.url);
      }
      SAVING.splice(SAVING.indexOf(e), 1); landed = true; continue;
    }
    if (!l) {
      if (e.line) {
        // A poll arriving while POST /orchestrator is still launching the agent can already see the newly written
        // line on disk. Hide that server twin until settleSaving() promotes the optimistic line to its real slug.
        if (!e.saved && e.requestId) {
          for (const list of ['lines', 'landed', 'backlog']) {
            if (Array.isArray(p[list])) p[list] = p[list].filter(x => x === e.line || x.orchestratorRequest !== e.requestId);
          }
        }
        e.line.stations = [];
        putStation(e.line, e.station);
        for (const extra of e.extraStations || []) putStation(e.line, extra);
        withFinishedStop(e.line); settleEnd(e.line);
        p.lines = [e.line, ...p.lines];
      }
      continue;
    }
    const twin = findRacingServerTwin(l, e);
    if (twin) {
      rememberStationImagePreviews(p, e.station, twin);
      l.stations = l.stations.filter(s => s !== twin);
    }
    if (!l.stations.includes(e.station) && !stationById(l, e.station.id)) putStation(l, e.station);
    for (const extra of e.extraStations || []) if (!l.stations.includes(extra) && !stationById(l, extra.id)) putStation(l, extra);
  }
  return landed;
}
function moveKey(map, from, to) { if (map && from in map) { map[to] = map[from]; delete map[from]; } }
// The server has it: the line and the node take the names it gave, on the page, in the address, and wherever this browser keeps them.
function settleSaving(e, saved, key) {
  const p = project(e.project), slug = saved.slug || saved.line, step = saved.step || '', oldLine = e.lineId, oldStep = e.station.id;
  e.saved = { slug, step, at:Date.now() };
  SAVED.set(oldLine, slug); if (step) SAVED.set(oldStep, step);
  for (const x of SAVING) if (x.lineId === oldLine) x.lineId = slug;
  const there = p && oldLine !== slug ? lineById(p, slug) : null, shown = p && lineById(p, oldLine);
  const targetLine = there || shown;
  const existingStep = step && targetLine ? (targetLine.stations || []).find(s => s.id === step && s !== e.station && !e.priorStationIds?.has(s.id) && !isSaving(s.id)) : null;
  if (existingStep) {
    rememberStationImagePreviews(p, e.station, existingStep);
    targetLine.stations = targetLine.stations.filter(s => s !== e.station);
    const idx = SAVING.indexOf(e);
    if (idx >= 0) SAVING.splice(idx, 1);
  } else if (step) {
    e.station.id = step;
  }
  // The server may have put it on a line that is already here, such as the line of the Canvas it was said beside, or a poll may have brought the new line first.
  if (p && shown && e.line === shown) {
    if (there) {
      for (const list of ['lines', 'landed', 'backlog']) p[list] = p[list].filter(l => l !== shown);
      for (const s of shown.stations) if (!s.finished && !stationById(there, s.id)) putStation(there, s);
    }
    Object.assign(shown, { id:slug, slug, topicPath:`lines/${slug}.md` });
    if (!there && oldLine !== slug) {
      for (const list of ['lines', 'landed', 'backlog']) if (Array.isArray(p[list]) && p[list].includes(shown)) p[list] = p[list].slice();
    }
  } else if (e.line && oldLine !== slug) {
    Object.assign(e.line, { id:slug, slug, topicPath:`lines/${slug}.md` });
  }
  const el = step && document.getElementById(`item-${oldStep}`);
  if (el) { el.id = `item-${step}`; el.dataset.step = step; }
  const was = `${oldLine}/${oldStep}`, now = `${slug}/${step || oldStep}`;
  delete S.handed?.[now];
  moveKey(S.handed, was, now); moveKey(S.askFor, was, now);
  if (oldLine !== slug) {
    if (Array.isArray(S.projects)) {
      const summary = S.projects.find(x => x.id === e.project);
      if (summary) {
        for (const list of ['lines', 'backlog']) {
          if (!Array.isArray(summary[list]) || !summary[list].some(x => x?.id === oldLine)) continue;
          const hasSlug = summary[list].some(x => x?.id === slug);
          summary[list] = hasSlug
            ? summary[list].filter(x => x?.id !== oldLine)
            : summary[list].map(x => (x?.id === oldLine ? { ...x, id:slug } : x));
        }
      }
    }
    if (S.routes?.[e.project]?.view === 'line' && S.routes[e.project].line === oldLine) {
      S.routes[e.project] = { ...S.routes[e.project], line:slug };
      if (typeof rememberTabs === 'function') rememberTabs();
    }
    if (typeof projectPositions !== 'undefined' && projectPositions?.get?.(e.project)?.route?.line === oldLine) {
      const savedPos = projectPositions.get(e.project);
      savedPos.route = { ...savedPos.route, line:slug };
      if (savedPos.lineFilter?.line === oldLine) savedPos.lineFilter = { ...savedPos.lineFilter, line:slug };
    }
    if (typeof renameLineVisit === 'function') renameLineVisit(e.project, oldLine, slug);
    const from = boxKey(`conv-${e.project}-${oldLine}`), to = boxKey(`conv-${e.project}-${slug}`);
    if (S.comp[from] && !S.comp[to]) S.comp[to] = S.comp[from];
    // A box that goes to this line goes to it by its new name.
    for (const c of Object.values(S.comp)) for (const f of [c.flags, c.defaults]) if (f?.topic === oldLine) f.topic = slug;
  }
  if (S.cur === e.project && S.route.view === 'line') {
    // A hash change may be waiting for its handler. Saving must not replace that navigation intent.
    const onRoute = typeof location === 'undefined' || (typeof routeToHash === 'function' && location.hash === '#' + routeToHash(S.route));
    let renamed = false;
    if (S.route.line === oldLine && oldLine !== slug) { S.route.line = slug; renamed = true; }
    if (S.route.step === oldStep && step && oldStep !== step) { S.route.step = step; renamed = true; }
    if (renamed && onRoute) { syncHash(true); embedShown(p, S.route); }
  }
  if (S.cur === e.project) refreshAfterChange();
  else if (typeof renderRail === 'function') renderRail();
  if (S.cur === e.project && S.route.view === 'line' && S.route.line === slug && !(typeof HOSTED !== 'undefined' && HOSTED) && !S.noLineOpenApi && p && !p.provisional && typeof openLineFast === 'function') {
    void openLineFast(p, slug, { fast:true }).then(changed => {
      if (changed && S.cur === e.project && S.route.view === 'line' && S.route.line === slug && !S.newPage && !S.shelfPage) refreshAfterChange();
    }, () => {});
  }
  refreshBehind(e.project);
  if (S.cur === e.project && S.route.view === 'line' && S.route.line === slug && !S.flying && typeof pollActivity === 'function') pollActivity();
}
// A save that failed takes its node off the page, and a line it started goes with it. What you wrote is back in the box.
function dropSaving(e, error, key, took) {
  const idx = SAVING.indexOf(e);
  if (idx >= 0) SAVING.splice(idx, 1);
  const p = project(e.project), l = p && lineById(p, e.lineId);
  if (l) l.stations = l.stations.filter(s => s !== e.station && !(e.extraStations || []).includes(s));
  const gone = Boolean(e.line && l === e.line);
  if (gone) for (const list of ['lines', 'landed', 'backlog']) p[list] = p[list].filter(x => x !== l);
  const onIt = S.cur === e.project && S.route.view === 'line' && S.route.line === e.lineId;
  const fromQuick = Boolean(e.fromQuickStart || key === 'quick-start');
  backInBox(fromQuick ? key : (gone || !l ? `home-${e.project}` : key), took);
  if (p?.provisional && !SAVING.some(x => x.project === e.project)) delete S.data[e.project];
  if (onIt && gone) {
    if (fromQuick && typeof openQuickStart === 'function') {
      if (typeof endFlight === 'function') endFlight();
      void openQuickStart({ projectId:e.noProject ? '' : e.project, noProject:Boolean(e.noProject) });
    } else {
      go({ view:'home' }, { replace:true });
    }
  }
  else if (S.cur === e.project) refreshAfterChange();
  toast(error.message);
}
// One save after another. A node on a line still being saved waits for that line's name.
function saveBehind(e, key, took, send) {
  const job = savingQueue.then(() => {
    const line = savedId(e.lineId);
    if (!e.line && isSaving(line)) throw new Error('Its task could not be saved, so this was not saved either.');
    return send(line);
  });
  savingQueue = job.catch(() => {});
  return e.done = job.then(saved => { settleSaving(e, saved, key); return saved; }, error => { dropSaving(e, error, key, took); return null; });
}
// Once the last save in a project is answered, its state and the project list are read again, behind the page.
const behind = {};
function refreshBehind(id) {
  if (SAVING.some(e => e.project === id && !e.saved)) return;
  if (behind[id]) { behind[id].again = true; return; }
  const run = behind[id] = { again:false };
  (async () => {
    try { do { run.again = false; await loadState(id, { force:true }); } while (run.again); } catch { /* The poll catches up. */ }
    delete behind[id];
    if (S.cur === id) { refreshAfterChange(); readOpenedLine(); }
    else if (typeof renderRail === 'function') renderRail();
    refreshSentProjects();
  })();
}
// A menu choice waits only for its own Ask, including settlement of the server's IDs.
// An unrelated later save must not hold up a choice whose Ask is already persisted.
function whenAskSaved(projectId, line, step, run) {
  const ready = () => { if (!isSaving(savedId(line)) && !isSaving(savedId(step))) run(); };
  const entry = SAVING.find(e => e.project === projectId && savedId(e.lineId) === savedId(line) && savedId(e.station.id) === savedId(step));
  if (entry && !entry.saved) {
    entry.done?.then(saved => { if (saved) ready(); }).catch(error => toast(error.message));
    return;
  }
  ready();
}
// Run with paints first, then uses this to send the server's ids once its own draft has finished saving behind the page.
async function waitForAskSaved(projectId, line, step) {
  const entry = SAVING.find(e => e.project === projectId && savedId(e.lineId) === savedId(line) && savedId(e.station.id) === savedId(step));
  let answered = null;
  if (entry && !entry.saved) {
    answered = await entry.done;
    if (!answered) return null;
  }
  const ids = { line:answered?.slug || answered?.line || savedId(line), step:answered?.step || savedId(step) };
  if (isSaving(ids.line) || isSaving(ids.step)) return null;
  return ids;
}
// A click on something not saved yet happens once it is, with the names the server gave. Going somewhere on the page never waits.
const GOES_ONLY = new Set(['open-line', 'open-step', 'row-open', 'peek-line', 'line-back', 'doc-back', 'next-open', 'find-open', 'line-stop', 'line-work', 'line-fold', 'line-side', 'panel-close', 'panel-pop', 'panel-details']);
function whenSaved(el, run) {
  if (GOES_ONLY.has(el.dataset.act) || ['unsent-run', 'unsent-run-auto', 'unsent-run-pick', 'unsent-paste-pick'].includes(el.dataset.act)) return false;
  const page = el.closest?.('#linePage'), waits = isSaving(el.dataset.line) || isSaving(el.dataset.step) || (page && !el.closest('.composer') && isSaving(S.route.line));
  if (!waits) return false;
  savingQueue.then(() => {
    for (const k of ['line', 'step']) if (el.dataset[k]) el.dataset[k] = savedId(el.dataset[k]);
    if (isSaving(el.dataset.line) || isSaving(el.dataset.step) || (page && isSaving(S.route.line))) return;
    run();
  });
  return true;
}
// A drawing that starts a line of its own: the Canvas opens, and what you draw comes back as that line's first node.
ACT['draw-line'] = el => {
  const p = project(); if (!p) return;
  const form = el?.closest?.('.composer') || $(`.composer[data-comp="home-${p.id}"]`) || $('.composer') || { dataset:{ comp:'home-' + p.id, on:'home' } };
  openDrawing(p, form, { from:el, asLine:true }).catch(error => toast(error.message));
};
