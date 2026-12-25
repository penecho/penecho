// New Line: its state and what it remembers.
// Quick Start (#start) and Quick Tasks: start a new Task in the last accessed project,
// another chosen project, or without a project (Quick Tasks in PenEcho's own state folder).
// Normally saves a draft (Not sent) or note; with Orchestrator on, the words become its job (start now or for later).
const QS_KEY = 'quick-start';
const QS_ORCH_KEY = 'penecho-quick-start-orch-v1';
const QS_ADD_SEEN_KEY = 'penecho-quick-start-add-seen-v1';
const QS = { projectId:'', lastActiveProjectId:'', explicitNone:false, branchTarget:null, pendingBranch:null, pendingNone:false, loadingProject:'', triedProject:'', sending:false, sendingMode:'', launching:false, orchOn:true, orchMode:'start', addOpen:false, addTab:'ui', addSeen:false, wfOverride:null, draftGen:0 };

// The Orchestrator toggle starts ON by default and is remembered across visits,
// without overriding "there is no project to run it in".
function qsReadOrchSaved() {
  try { return localStorage.getItem(QS_ORCH_KEY) !== '0'; } catch { return true; }
}
function qsWriteOrchSaved(on) {
  try { localStorage.setItem(QS_ORCH_KEY, on ? '1' : '0'); } catch { /* Only a convenience. */ }
}
// Expand the unified + panel once on the very first visit to this page, then never auto-open it again.
function qsHasSeenAddPanel() {
  if (QS.addSeen) return true;
  try { return localStorage.getItem(QS_ADD_SEEN_KEY) === '1'; } catch { return false; }
}
function qsMarkSeenAddPanel() {
  QS.addSeen = true;
  try { localStorage.setItem(QS_ADD_SEEN_KEY, '1'); } catch { /* Only a convenience. */ }
}
function qsConsumeFirstVisitAddOpen() {
  // A phone has no Attach box, and its place under the box is the Autopilot | Direct switch.
  if (typeof matchMedia === 'function' && matchMedia('(max-width: 600px)').matches) return false;
  if (typeof qsAddPanelHTML !== 'function' || qsHasSeenAddPanel()) return false;
  qsMarkSeenAddPanel();
  return true;
}
QS.orchOn = qsReadOrchSaved();
const qsIsOrch = () => Boolean(QS.orchOn && qsSelectedProject());
const QSMore = { el:null, fly:null, kind:'', anchor:null, generation:0 };
const quickLines = () => (Array.isArray(S.projects) ? S.projects.find(p => p.quickLines) : null);

async function ensureQuickLines() {
  if (quickLines()) return quickLines();
  const res = await api('/quick-lines', { method:'POST' });
  if (res?.project) {
    if (Array.isArray(S.projects) && !S.projects.some(p => p.id === res.project.id)) S.projects.push(res.project);
    loadProjects().catch(() => {});
    return quickLines() || res.project;
  }
  await loadProjects();
  return quickLines();
}

function quickStartHash(hash) {
  return !HOSTED && (hash === '#start' || /^#start\/[^/?#]+$/.test(String(hash || '')));
}
function parseQuickStartHash(hash) {
  if (!quickStartHash(hash)) return null;
  const parts = String(hash).replace(/^#/, '').split('/');
  if (parts.length < 2) return { projectId:'' };
  try { return { projectId:decodeURIComponent(parts[1]) }; } catch { return { projectId:'' }; }
}
const quickStartHashFor = () => (QS.projectId ? `#start/${encodeURIComponent(QS.projectId)}` : '#start');

function qsEligibleProjects() {
  if (typeof railOrder === 'function') return railOrder().filter(p => !p.missing && !p.archived && !p.myCanvases && !p.quickLines);
  return (S.projects || []).filter(p => !p.missing && !p.archived && !p.myCanvases && !p.quickLines);
}
function qsDefaultProjectId() {
  const eligible = qsEligibleProjects();
  if (!eligible.length) return '';
  if (S.cur && eligible.some(p => p.id === S.cur)) return S.cur;
  const byOpened = eligible.filter(p => Number(p.lastOpenedAt) > 0).sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0));
  if (byOpened.length) return byOpened[0].id;
  return eligible[0].id;
}
function qsEnsureDefaultProject() {
  if (QS.projectId) {
    if (qsEligibleProjects().some(p => p.id === QS.projectId)) return;
    QS.projectId = '';
    QS.branchTarget = null;
  }
  if (!QS.explicitNone) QS.projectId = qsDefaultProjectId();
}
function qsSelectedProject() {
  if (!QS.projectId) return null;
  const hit = qsEligibleProjects().find(p => p.id === QS.projectId);
  if (!hit) { QS.projectId = ''; QS.branchTarget = null; return null; }
  return hit;
}
function qsProjectState() {
  const p = qsSelectedProject();
  return p ? S.data[p.id] || null : null;
}

function qsStoragePathLabel() {
  const raw = quickLines()?.docsPath || S.quickLinesPath || '';
  if (!raw) return '';
  return typeof shortPath === 'function' ? shortPath(raw) : raw;
}

// With more than one code folder the target names its folder too, as the home's box does (composer.js boxTarget).
function qsBranchTargetFor(state, chosen = QS.branchTarget) {
  if (!state) return null;
  const fp = typeof projectFolders === 'function' && projectFolders(state) ? folderProject(state, (!chosen?.off && chosen?.folder) || homeFolder(state)) : state;
  if (fp.git !== true) return fp.folder ? { main:true, folder:fp.folder, noGit:true } : null;
  if (chosen?.branch && fp.branches?.[chosen.branch]?.merged) {
    if (chosen === QS.branchTarget) QS.branchTarget = null;
    chosen = null;
  }
  const t = chosen && (!fp.folder || chosen.off || (chosen.folder || fp.folder) === fp.folder) ? chosen : { main:true };
  return fp.folder && !t.off ? { ...t, folder:fp.folder } : t;
}

function qsProjectPickerHTML() {
  const proj = qsSelectedProject();
  if (!proj) {
    const loc = qsStoragePathLabel();
    const title = loc ? `Saved locally in ${loc}` : 'Saved locally in Quick Tasks';
    return `<button type="button" class="qs-meta-btn qs-project-pick is-none" data-act="qs-pick-project" aria-haspopup="menu" title="${esc(title)}">${ic('spark', 13)}<span class="qs-proj-name">Quick Task</span>${ic('down', 12)}</button>`;
  }
  const pathText = proj.code || proj.docsPath || '';
  const shownPath = pathText ? (typeof shortPath === 'function' ? shortPath(pathText) : pathText) : proj.name;
  return `<button type="button" class="qs-meta-btn qs-project-pick is-picked" data-act="qs-pick-project" aria-haspopup="menu" title="${esc(shownPath)}">${glyph(proj, 17)}<span class="qs-proj-name">${esc(proj.name)}</span>${ic('down', 12)}</button>`;
}
