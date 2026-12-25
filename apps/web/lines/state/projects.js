// Projects, agents and archives.
async function resolveMissingLine(p, id) {
  if (!p?.id || !id) return false;
  const resolvedId = typeof savedId === 'function' ? savedId(id) : id;
  if (lineById(p, resolvedId)) return true;
  if (typeof isSaving === 'function' && isSaving(resolvedId)) {
    const entry = typeof SAVING !== 'undefined' && Array.isArray(SAVING)
      ? SAVING.find(e => e.project === p.id && !e.saved && e.lineId === resolvedId)
      : null;
    if (!entry?.done) return false;
    await entry.done.catch(() => null);
    const nextId = typeof savedId === 'function' ? savedId(resolvedId) : resolvedId;
    const cur = S.data[p.id];
    return Boolean(cur && lineById(cur, nextId));
  }
  const key = `${p.id}\0${resolvedId}`;
  const existing = resolvingLines.get(key);
  if (existing) return existing;
  const run = (async () => {
    const canFastOpen = !(typeof HOSTED !== 'undefined' && HOSTED) && !S.noLineOpenApi && !S.noViews
      && p.partial === 'light' && !p.provisional && !p.everyLine && typeof openLineFast === 'function';
    let notFound = false;
    if (canFastOpen) {
      try {
        await openLineFast(p, resolvedId, { fast:true, fresh:true });
        if (S.data[p.id] && lineById(S.data[p.id], resolvedId)) {
          missingLinesChecked.delete(key);
          return true;
        }
      } catch (error) {
        if (error?.status === 404 && error?.code === 'NOT_FOUND') notFound = true;
        else if ((error?.status === 404 && error?.code !== 'NOT_FOUND') || error?.status === 405 || error?.status === 400) S.noLineOpenApi = true;
      }
    }
    if (!notFound) {
      try {
        await loadState(p.id, { force:true, route:{ view:'line', line:resolvedId } });
      } catch {
        // Fall through to the authoritative check below.
      }
    }
    const cur = S.data[p.id];
    if (cur && lineById(cur, resolvedId)) {
      missingLinesChecked.delete(key);
      return true;
    }
    markMissingLineChecked(cur || p, resolvedId);
    return false;
  })().finally(() => {
    if (resolvingLines.get(key) === run) resolvingLines.delete(key);
  });
  resolvingLines.set(key, run);
  return run;
}
// adoptState can replace a visible sidebar list while a request is pending.
// Its tag always refers to the arrays from /projects, never that replacement.
const sidebarRows = new WeakMap();
async function loadProjects({ first = false } = {}) {
  const request = stateRequest;
  const knownRows = new Map();
  if (!first && !HOSTED) for (const p of S.projects) {
    const rows = sidebarRows.get(p);
    if (rows && !archivesFor(p.id).length && knownRows.size < 150) knownRows.set(p.rowsTag, rows);
  }
  const path = first && !HOSTED ? '/projects?first=1' : knownRows.size ? '/projects?rows=' + [...knownRows.keys()].join(',') : '/projects';
  const { projects, base, caseInsensitive, quickLinesPath, firstOpen, held, schedules, examplesOffer } = await api(path);
  // The quiet mark by the rail's Schedules entrance: how many run now and how many wait for you (PE-1606).
  S.railSchedules = schedules && typeof schedules === 'object'
    ? { count:Number(schedules.count) || 0, running:Number(schedules.running) || 0, needs:Number(schedules.needs) || 0, at:Date.now() }
    : { count:0, running:0, needs:0, at:Date.now() };
  window.PenEchoProjects?.useBase(base, { caseInsensitive });
  for (const p of projects) {
    const prior = knownRows.get(p.rowsTag);
    if (!p.lines && prior?.id === p.id) Object.assign(p, { lines:prior.lines, landed:prior.landed, backlog:prior.backlog });
    if (request >= (archiveSummaryFences.get(p.id) || 0)) {
      if (p.rowsTag && p.lines) sidebarRows.set(p, { id:p.id, lines:p.lines, landed:p.landed, backlog:p.backlog });
      continue;
    }
    delete p.rowsTag;
    const known = S.projects.find(summary => summary.id === p.id);
    if (known) Object.assign(p, { lines:known.lines, backlog:known.backlog });
  }
  S.projects = projects;
  if (missingLinesChecked.size) {
    for (const p of projects) {
      for (const l of [...(p.lines || []), ...(p.backlog || [])]) if (l?.id) forgetMissingLine(p.id, l.id);
    }
  }
  if (S.route?.view === 'bots' && typeof BotsPage !== 'undefined') BotsPage.refresh();
  S.firstOpen = firstOpen === true;
  S.foldersHeld = held === true;
  S.examplesOffer = !HOSTED && examplesOffer && typeof examplesOffer === 'object' ? examplesOffer : null;
  if (quickLinesPath) S.quickLinesPath = quickLinesPath;
  if (typeof renderExamplesOffer === 'function') renderExamplesOffer();
  return projects;
}
async function loadAgents() {
  const agentsReq = api('/agents');
  const presetsReq = !HOSTED ? api('/agent-presets').catch(() => null) : null;
  const { agents, thisComputer, openFolderLabel, revealFileLabel } = await agentsReq;
  S.agents = agents;
  S.thisComputer = thisComputer === true;
  S.openFolderLabel = S.thisComputer ? openFolderLabel || "" : "";
  S.revealFileLabel = S.thisComputer ? (revealFileLabel || (/Finder/i.test(S.openFolderLabel) ? 'Reveal in Finder' : /Explorer/i.test(S.openFolderLabel) ? 'Show in File Explorer' : S.openFolderLabel ? 'Show in folder' : '')) : "";
  for (const a of agents) AGENTS[a.id] = { ...a, role:project()?.roles?.[a.id] || a.role };
  // Saved agents (Settings): a runner with a model and effort under a name. A server without them runs each runner as itself.
  // On penecho.ai they are the saved agents of the computers that sync the project (hosted.js).
  if (presetsReq) S.presets = await presetsReq;
  else if (typeof hostedPresets === 'function') hostedPresets();
  else S.presets = null;
  if (!HOSTED && typeof loadAgentQuotas === 'function') loadAgentQuotas({ refreshStale:false });
  if (typeof refreshAgentsSetupHint === 'function') refreshAgentsSetupHint();
  if (S.quickStart && typeof refreshQuickStart === 'function') refreshQuickStart();
}
// The saved agents that can run here, and PenEcho's default one.
const runnablePresets = () => (S.presets?.presets || []).filter(x => x.available && runnableAgents().some(a => a.id === x.agent));
const runPresets = () => runnablePresets().filter(x => x.showInPicker !== false);
const autoPresets = () => {
  const all = runnablePresets(), hasSaved = all.some(x => !x.auto);
  return all.filter(x => x.showInPicker !== false && (!hasSaved || (!x.auto && x.allowDelegation !== false)));
};
const presetById = id => runnablePresets().find(x => x.id === id) || null;
const defaultPreset = () => presetById(S.presets?.default);
const availableAgents = () => S.agents.filter(a => a.available);
function applyRoles(p) { for (const a of S.agents) AGENTS[a.id] = { ...a, role:p?.roles?.[a.id] || a.role }; }

const allLines = p => [...p.lines, ...p.landed, ...p.backlog];
const lineById = (p, id) => allLines(p).find(l => l.id === id);
// Keep archive changes in the view until the write is followed by an authoritative state read.
const lineArchiveChanges = new Map(), lineArchiveSources = new WeakMap(), archiveSummaryFences = new Map();
const archivesFor = id => lineArchiveChanges.get(id) || [];
const lineArchiveChange = (pid, id) => lineArchiveChanges.get(pid)?.find(change => change.ids.has(id));
function setLineArchiveChanges(id, changes) {
  if (changes.length) lineArchiveChanges.set(id, changes);
  else lineArchiveChanges.delete(id);
}
function invalidateArchiveReads(id) {
  invalidateStateReads(id);
  archiveSummaryFences.set(id, stateRequest);
}
function archiveSource(p) {
  const prior = lineArchiveSources.get(p);
  if (!prior) return p;
  for (const name of LINE_LISTS) {
    if (p[name] === prior.shown[name]) continue;
    // The composer can insert or remove a new Line while the archive is on its way.
    const shown = new Set(prior.shown[name]), now = new Set(p[name]);
    prior.base[name] = [...p[name].filter(l => !shown.has(l)), ...prior.base[name].filter(l => !shown.has(l) || now.has(l))];
    prior.shown[name] = p[name];
  }
  return { ...p, ...prior.base };
}
function showLineArchives(p, { read = false } = {}) {
  let changes = archivesFor(p.id);
  if (read && changes.some(change => change.saved)) {
    // Both light and rail state carry the complete lifecycle lists. Reads begun
    // before the write are fenced by invalidateArchiveReads.
    changes = changes.filter(change => !change.saved);
    setLineArchiveChanges(p.id, changes);
    if (S.cur === p.id && S.route.view === 'archive') S.archiveReadChanged = p.id;
  }
  if (!changes.length && !lineArchiveSources.has(p)) return;
  const source = archiveSource(p), base = { lines:source.lines, backlog:source.backlog, landed:source.landed };
  if (!changes.length) {
    Object.assign(p, base);
    lineArchiveSources.delete(p);
    return;
  }
  const byId = new Map(changes.flatMap(change => [...change.ids].map(id => [id, change])));
  const archive = l => {
    const change = byId.get(l.id);
    if (!change) return l;
    return { ...l, ...(!l.archived ? { archived:true, closed:true, status:'closed', archivePreview:true } : {}), archiving:!change.saved,
      ...(change.outdated && l.id === change.root ? { outdated:true } : {}),
      ...(change.operation ? { archiveOperation:change.operation, ...(l.id !== change.root ? { archivedWith:change.root } : {}) } : {}) };
  };
  const moved = [...base.lines, ...base.backlog].filter(l => byId.has(l.id));
  const shown = { lines:base.lines.filter(l => !byId.has(l.id)), backlog:base.backlog.filter(l => !byId.has(l.id)), landed:[...base.landed, ...moved].map(archive) };
  lineArchiveSources.set(p, { base, shown });
  Object.assign(p, shown);
}
// Direct subtasks and parent Orchestrator Task(s) resolved from the loaded project state (PE-764/PE-765).
function orchestratorLinks(p) {
  const lines = allLines(p), bySlug = new Map(lines.map(line => [line.id, line])), byCode = new Map(), parents = new Map();
  for (const line of lines) {
    const code = line.orchestratorRef || line.code;
    if (code) byCode.set(code, byCode.has(code) ? null : line);
  }
  for (const line of lines) {
    const parent = line.orchestratedBySlug ? bySlug.get(line.orchestratedBySlug) : byCode.get(line.orchestratedBy);
    if (parent?.orchestratorRef && parent.id !== line.id) parents.set(line.id, parent);
  }
  return { bySlug, parents };
}
const subLinesOf = (p, l) => {
  if (!p || !l?.orchestratorRef) return [];
  const { bySlug, parents } = orchestratorLinks(p);
  return [...parents].filter(([, parent]) => parent.id === l.id).map(([id]) => bySlug.get(id));
};
const parentLinesOf = (p, l) => (!p || !l ? [] : l.orchestratedBySlug
  ? allLines(p).filter(parent => parent.id === l.orchestratedBySlug && parent.orchestratorRef && parent.id !== l.id)
  : allLines(p).filter(parent => parent.id !== l.id && parent.orchestratorRef && parent.orchestratorRef === l.orchestratedBy));

function archiveScope(p, selected) {
  const { bySlug, parents } = orchestratorLinks(p);
  const children = new Map();
  for (const [id, parent] of parents) {
    if (!children.has(parent.id)) children.set(parent.id, []);
    children.get(parent.id).push(id);
  }
  const tree = line => {
    const seen = new Set([line.id]), queue = [line.id];
    let cycle = false;
    for (const id of queue) for (const child of children.get(id) || []) {
      if (seen.has(child)) cycle = true;
      else { seen.add(child); queue.push(child); }
    }
    return { cycle, children:queue.slice(1).map(id => bySlug.get(id)).filter(child => !child.archived) };
  };
  const scopes = selected.map(line => ({ line, ...(line.orchestratorRef ? tree(line) : { children:[] }) }));
  const covered = new Set(scopes.flatMap(scope => scope.children.map(child => child.id)));
  const roots = scopes.filter(({ line, cycle }) => cycle || !covered.has(line.id));
  const moving = [...new Map([...selected, ...scopes.flatMap(scope => scope.children)].map(line => [line.id, line])).values()];
  return { roots, moving };
}
// Shared Orchestrator route labels used on both the Orchestrator tab and Line detail (PE-660 / PE-894).
const ORCH_ROUTE = { self:['Worked alone', 'Worked alone'], delegate:['Delegation planned', 'Delegated'], split:['Split planned', 'Split'] };
const orchRouteLabel = (route, hasChildren) => ORCH_ROUTE[route]?.[hasChildren ? 1 : 0] || '';
const orchReviewStepId = workId => `${workId}--review`;
function orchReviewStation(l, s) {
  if (!s || !isWork(s) || s.kind === 'review' || s.isReview || !(s.reviewing || (s.reviewStopped && typeof s.reviewStopped === 'object') || (s.review && typeof s.review === 'object'))) return null;
  const pending = s.reviewing && s.reviewPending && typeof s.reviewPending === 'object' ? s.reviewPending : null;
  const stopped = !s.reviewing && s.reviewStopped && typeof s.reviewStopped === 'object' ? s.reviewStopped : null;
  const r = !s.reviewing && !stopped && s.review && typeof s.review === 'object' ? s.review : null;
  const info = r || pending || stopped || {};
  const unexpected = Boolean(stopped && stopped.stopWhy !== 'stopped');
  const state = s.reviewing ? 'active' : stopped ? (unexpected ? 'error' : 'off') : 'done';
  return {
    id:orchReviewStepId(s.id),
    index:s.index,
    kind:'orch-review',
    isOrchReview:true,
    workId:s.id,
    workLabel:stepLabel(s),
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
    agent:info.agent || '',
    took:r?.took || '',
    when:r?.at || stopped?.stoppedAt || pending?.startedAt || '',
    out:r ? (r.note || r.next || (r.verdict === 'unverified' ? 'Unverified' : r.score ? `${r.score}/5` : '')) : stopped ? (stopped.reason || 'Stopped') : 'Reviewing…',
    text:'',
    files:[],
    pictures:[],
    refers:[],
    detail:'',
  };
}
function stationById(l, id) {
  if (!l || !id) return null;
  const direct = l.stations?.find(s => s.id === id);
  if (direct) return direct;
  const m = /^(.+)--review$/.exec(String(id));
  if (!m) return null;
  const work = l.stations?.find(s => s.id === m[1]);
  return work ? orchReviewStation(l, work) : null;
}
// A line can hold nothing yet, or nothing any more once its last note is removed; it is then at an empty stop.
const NO_STATION = Object.freeze({});
const currentStation = l => [...l.stations].reverse().find(s => s.state === 'active') || l.stations.find(s => ['wait', 'error'].includes(s.state)) || (l.landed ? l.stations[l.stations.length - 1] : l.stations.find(s => s.state === 'todo')) || l.stations[l.stations.length - 1] || NO_STATION;
function lineState(l) {
  return LINE_STATUS.lineState(l);
}
const openQuestions = l => l.questions || [];
// The question an agent ended its reply on. In its own app, that is how it waits for you.
function questionIn(text) {
  const last = String(text || '').trim().split(/\n\s*\n/).pop().replace(/[*_`]/g, '');
  const end = last.split(/(?<=[.!?])\s+|(?<=[。！？])|\n/).filter(x => x.trim()).pop()?.replace(/^[\s\-•\d.)]+/, '').trim() || '';
  return /[?？]$/.test(end) ? end : '';
}
function askedYou(l) {
  if (!['ready', 'landed'].includes(lineState(l)) || l.archived || l.stations.some(s => s.unsent)) return '';
  const last = [...l.stations].reverse().find(s => s.kind !== 'merge' && s.kind !== 'deliver' && s.kind !== 'orch-review');
  return last && last.kind !== 'ask' ? questionIn(l.result?.text || last.out) : '';
}
// The branch a line is on, and how many lines share it, so that is plain from either of them.
// A line that only asks for a merge is not work on the branch, so it neither counts here nor offers a merge of its own.
// With more than one code folder a branch name belongs to one folder: the same name in another folder is another branch, with its own trunk.
const lineFolderOf = (p, l) => (l.codeFolder || p.folders?.[0]?.path || '');
const manyFolders = p => !p.folder && Array.isArray(p.folders) && p.folders.length > 1;
const sameFolder = (p, a, b) => !manyFolders(p) || lineFolderOf(p, a) === lineFolderOf(p, b);
const folderOfLine = (p, l) => (manyFolders(p) ? p.folders.find(f => f.path === lineFolderOf(p, l)) || p.folders[0] : null);
const trunkOfLine = (p, l) => folderOfLine(p, l)?.trunk ?? p.trunk;
const lineMates = (p, l) => (l.branch ? (p.lines || []).filter(x => x.branch === l.branch && !x.mergeOf && sameFolder(p, x, l)).length : 0);
// count:false leaves out the "N lines" badge (a Line's own header only names its branch; the count stays in the tooltip).
const branchChip = (p, l, { count = true } = {}) => { const mates = lineMates(p, l); return `<span class="row-branch" title="${esc(mates > 1 ? `${mates} tasks on ${l.branch}` : l.branch)}">${ic('branch', 13)}${esc(l.branch)}${count && mates > 1 ? `<em>${mates} tasks</em>` : ''}</span>`; };
// What Git says about a line's branch. Until it has said, merging stays on offer and the server has the last word.
const branchInfo = (p, l) => (folderOfLine(p, l)?.branches || p.branches)?.[l.branch] || {};
const canMerge = (p, l) => Boolean(l.branch) && !l.mergeOf && branchInfo(p, l).mergeable !== false;
// A branch merges back to where it came from.
function mergeTarget(p, l) {
  const parent = branchInfo(p, l).parent, host = parent && (p.lines || []).find(x => x.branch === parent && sameFolder(p, x, l));
  return host ? { to:host.id, name:parent } : { to:null, name:l.base || trunkOfLine(p, l) };
}
// What a whole branch merged into the trunk does to the lines on it, said before you choose: the Finished ones are marked merged once Git shows the merge, and stay on the home until you archive them.
function mergeOutcome(p, l) {
  const trunk = trunkOfLine(p, l), on = (p.lines || []).filter(x => x.branch === l.branch && !x.mergeOf && sameFolder(p, x, l));
  const goes = on.filter(x => x === l || (['ready', 'done'].includes(x.status) && !x.commit && !x.combined && (x.base || trunk) === trunk));
  return { goes, stays:on.filter(x => !goes.includes(x)) };
}
function mergeOutcomeHTML(p, l) {
  if (!l?.branch) return '';
  const { goes, stays } = mergeOutcome(p, l);
  const why = x => (x.stations.some(s => s.unsent) ? 'Not sent' : STATE_TEXT[lineState(x)] || '');
  const list = (rows, note) => `<ul>${rows.map(x => `<li><span>${esc(x.title)}</span>${note ? `<em>${esc(note(x))}</em>` : ''}</li>`).join('')}</ul>`;
  return `<div class="merge-after"><p>Once <code>${esc(l.branch)}</code> is in <code>${esc(trunkOfLine(p, l))}</code></p>
    <h4>${ic('check', 14)}${goes.length === 1 ? 'Marked merged and stays' : `${goes.length} tasks marked merged and stay`} on the home</h4>${list(goes)}
    ${stays.length ? `<h4>${ic('branch', 14)}${stays.length === 1 ? 'Stays' : `${stays.length} stay`} unmerged on the home</h4>${list(stays, why)}` : ''}</div>`;
}
// A subtask the Orchestrator runs never needs you directly: its questions go to the parent Orchestrator (PE-1779, PE-1829).
const needsLook = (p, l) => LINE_STATUS.orchOwned(l) ? false : ['wait', 'error'].includes(lineState(l)) || openQuestions(l).length > 0 || l.stations.some(s => s.unsent) || Boolean(askedYou(l) && !repliedTo(p, l, askedYou(l)));
const needList = p => (p.lines || []).filter(l => needsLook(p, l));
const needsYou = p => needList(p).length;
const working = p => (p.lines || []).filter(l => lineState(l) === 'working' || workRunning(l) || (typeof isReviewPending === 'function' && isReviewPending(l))).length;
const summaryNeeds = s => (s.lines || []).filter(l => ['waiting', 'stopped'].includes(l.status) || l.questions).length;
const summaryWorking = s => (s.lines || []).filter(l => l.status === 'working' || l.shown === 'working').length;
const folderLabel = p => String(p.vault?.path || p.docsPath || p.name).split('/').filter(Boolean).pop() || p.name;

// ---------- Paths inside the docs folder ----------
function resolvePath(fromFile, href) {
  if (/^(data:|https?:|blob:|#)/.test(href)) return href;
  const parts = fromFile.split('/').slice(0, -1);
  for (const seg of href.split('/')) { if (seg === '..') parts.pop(); else if (seg !== '.') parts.push(seg); }
  return parts.join('/');
}
// Agents also write a link from the docs folder, not from the file it is in: files/<line>/plan.md in a Work.
function linkedPath(fromFile, href) {
  const at = resolvePath(fromFile, href), plain = String(href).replace(/^\.\//, '');
  return /^files\//.test(plain) && !/^files\//.test(at) ? plain : at;
}
function relPath(fromFile, toFile) {
  const from = fromFile.split('/').slice(0, -1), to = toFile.split('/');
  let i = 0;
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++;
  return '../'.repeat(from.length - i) + to.slice(i).join('/');
}
// A knowledge Topic is a file of the project even on the Home, whose state lists no files.
const fileEntry = (p, path) => (p?.files?.length ? filesByPath(p.files).get(path) : undefined) || missedFile(p, path) || (p?.knowledge?.some(t => t.path === path) || (path === 'understanding.md' && p?.understanding) ? { path, mtime:0, size:0 } : undefined);
// The list of files by path, made once for each list: a page looks up hundreds of them in a folder of thousands.
const FILES_BY_PATH = new WeakMap();
function filesByPath(files) {
  let known = FILES_BY_PATH.get(files);
  if (!known || known.count !== files.length) { known = { count:files.length, map:new Map() }; for (const f of files) if (!known.map.has(f.path)) known.map.set(f.path, f); FILES_BY_PATH.set(files, known); }
  return known.map;
}
// A file looked for while the folder's list is not read: an open line's own files are all here; genuine relative docs-folder paths
// from other lines are resolved via a tiny POST /files/lookup batch (main.js readLineFiles) instead of pulling the entire files list.
const missedFiles = new Set(), missedFilePaths = new Map(), probedFilePaths = new Map(), probingFilePaths = new Map(), lookedUpFiles = new Map();
function clearMissedFiles(id) { missedFiles.delete(id); missedFilePaths.delete(id); }
