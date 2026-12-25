// The Orchestrator page.
// The Orchestrator coordinates Works. Statistics shows the agent record and the prices used to choose agents.
const orchBoxKey = () => `orch-${boxKey(ORCH.project)}`;
const orchRequestId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
const ORCH = { project:'', data:null, stats:null, statsKey:'', loading:false, last:0, timer:0, kind:'', recordSort:'works', recordOpen:new Set(), recordAll:false, ratingsAll:false, get draft() { return comp(orchBoxKey()); } };
const ORCH_AGENT = 'penecho-orchestrator-agent-v1', ORCH_EVERY = 3000;
const ORCH_NEW_LINE_MODEL = 'penecho-new-line-autopilot-model-v1';
let orchNewLineModel = '';
try { orchNewLineModel = localStorage.getItem(ORCH_NEW_LINE_MODEL) || ''; } catch { /* Only a convenience. */ }
const ORCH_PAGE_SIZE = 10;
const defaultOrchSessionView = { query:'', status:'', page:1 };
const orchSessionView = { ...defaultOrchSessionView };
const ORCH_KIND = { plan:'Plan', research:'Research', design:'Design', build:'Build', check:'Check', write:'Write' };
const ORCH_LEGACY_KIND = { code:'build', fix:'build', chat:'plan', idea:'plan', docs:'write', doc:'write', learn:'write', learning:'write', test:'check', tests:'check', verify:'check', audit:'check', slides:'design', data:'research' };
const orchKindKey = value => String(value || '').trim().toLowerCase();
const orchKind = value => {
  const k = orchKindKey(value);
  if (!k || k === 'review') return '';
  return Object.hasOwn(ORCH_KIND, k) ? k : (ORCH_LEGACY_KIND[k] || '');
};
const orchWorkKindLabel = value => {
  const kind = orchKind(value);
  return kind ? ORCH_KIND[kind] : '';
};
const ORCH_WORK = { done:'Finished', active:'Working', wait:'Needs you', todo:'Waiting its turn', off:'Stopped', error:'Error' };

// On penecho.ai these are the saved agents of the computers that sync the project (hosted.js hostedPresets).
const orchPresets = () => (S.presets?.presets || []).filter(x => x.available && x.showInPicker !== false);
function orchPreset() {
  const all = orchPresets();
  let kept = ''; try { kept = localStorage.getItem(ORCH_AGENT) || ''; } catch { /* Only a convenience. */ }
  return all.find(x => x.id === kept) || all.find(x => x.id === S.presets?.default) || all[0] || null;
}
const orchMoney = n => n == null ? '—' : n === 0 ? '$0' : n < 0.01 ? `$${n.toFixed(4)}` : n < 10 ? `$${n.toFixed(2)}` : `$${Math.round(n)}`;
const orchTokens = n => !n ? '—' : n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n);

function orchUseProject(p) {
  orchResume();
  if (ORCH.project === p.id) return;
  Object.assign(orchSessionView, defaultOrchSessionView);
  if (ORCH.timer) clearTimeout(ORCH.timer);
  Object.assign(ORCH, { project:p.id, data:null, stats:null, statsKey:'', last:0, rev:null, loading:false, timer:0, error:'', kind:'', kinds:[],
    recordSort:'works', recordOpen:new Set(), recordAll:false, ratingsAll:false });
  ORCH.draft.project = p.id;
  delete ORCH.draft.flags.saveForLater;
}
const ORCH_GUIDE = 'penecho-orchestrator-guide-v2';
const ORCH_AGENTS_OPEN = 'penecho-orchestrator-agents-open-v1';
// The agents panel is shown on a first visit; hiding it is the person's choice, kept in this browser.
function orchAgentsShown() {
  try { return localStorage.getItem(ORCH_AGENTS_OPEN) !== 'closed'; } catch { return true; }
}
let orchGuideOpen;
function orchGuideVisible() {
  if (orchGuideOpen == null) { try { orchGuideOpen = localStorage.getItem(ORCH_GUIDE) !== 'dismissed'; } catch { orchGuideOpen = true; } }
  return orchGuideOpen;
}
// First visit: why hand a job to the Orchestrator, one small picture each, and starters that fill the box (PE-634, PE-639, PE-649).
const ORCH_STARTERS = [
  { text:'Make a short deck from the attached meeting notes that explains the decisions to the team.', make:'slides', label:'A deck from meeting notes' },
  { text:'Ask two agents for their view on this plan, compare their answers and recommend one.', label:'Two opinions, compared' },
  { text:'Find and fix the bug described below, add a test for it and report what changed.', label:'Fix a bug, with a test' },
];
// Each picture is drawn in the page's own colours: grey strokes, the accent for what the reason is about.
const ORCH_PIC = {
  split:'<rect x="4" y="16" width="18" height="16" rx="3" class="a"/><path d="M22 24h6M28 24c4 0 4-14 10-14M28 24h10M28 24c4 0 4 14 10 14"/><rect x="38" y="5" width="22" height="10" rx="2.5"/><rect x="38" y="19" width="22" height="10" rx="2.5"/><rect x="38" y="33" width="22" height="10" rx="2.5"/>',
  cost:'<rect x="4" y="6" width="26" height="9" rx="2.5" class="a"/><rect x="4" y="20" width="16" height="9" rx="2.5"/><rect x="4" y="34" width="10" height="9" rx="2.5"/><path d="M34 10.5h8M24 24.5h18M18 38.5h24" stroke-dasharray="2 3"/><circle cx="51" cy="10.5" r="6.5" class="a"/><circle cx="51" cy="24.5" r="5"/><circle cx="51" cy="38.5" r="3.5"/>',
  learn:'<path d="M4 44h56"/><rect x="9" y="28" width="9" height="16" rx="2"/><rect x="24" y="12" width="9" height="32" rx="2" class="a"/><rect x="39" y="22" width="9" height="22" rx="2"/><path d="M28.5 2.5l1.6 3.3 3.6.5-2.6 2.5.6 3.6-3.2-1.7-3.2 1.7.6-3.6-2.6-2.5 3.6-.5z" class="f"/>',
  watch:'<rect x="4" y="4" width="56" height="40" rx="5"/><path d="M11 15l3 3 5-6M11 27l3 3 5-6" class="a"/><circle cx="15" cy="37" r="3" class="dot"/><path d="M25 15h28M25 27h22M25 37h26"/>',
  lines:'<path d="M4 30h56"/><path d="M24 30c4 0 6-16 12-16h24" class="a"/><circle cx="12" cy="30" r="3.5" class="f"/><circle cx="24" cy="30" r="3.5" class="f"/><circle cx="44" cy="14" r="3.5" class="fa"/><circle cx="52" cy="30" r="3.5" class="f"/>',
  local:'<rect x="10" y="5" width="44" height="29" rx="3"/><path d="M4 40h56l-4 5H8z"/><circle cx="22" cy="19.5" r="4.5" class="a"/><circle cx="32" cy="19.5" r="4.5"/><circle cx="42" cy="19.5" r="4.5"/>',
};
const ORCH_WHY = [
  ['split', 'Splits big jobs', 'Breaks a large job into smaller ones when parallel work finishes faster, and runs them side by side.'],
  ['cost', 'Quality × Time routing', 'Picks the strongest proven agent for each kind of work, balancing demonstrated quality, live load, and measured completion time.'],
  ['learn', 'Rates every finished job', 'Scores each agent’s work as it finishes, and uses those scores to choose agents for each kind of job.'],
  ['watch', 'Watches and checks', 'Follows every job, runs independent Challengers and checks against your goal, and self-fixes before reporting back.'],
  ['lines', 'Nothing hidden', 'Every job is a Task you can open, steer or stop, with full verification proof.'],
  ['local', 'Uses the agents you have', 'Works with the agents you already set up, on your own computer.'],
];
function orchGuideHTML() {
  return `<section id="orchGuide" class="orch-guide" aria-labelledby="orchGuideTitle" ${orchGuideVisible() ? '' : 'hidden'}>
    <h2 id="orchGuideTitle" tabindex="-1">Hand over the whole job. The Orchestrator puts the right agents on it and keeps watch.</h2>
    <ul class="orch-why">${ORCH_WHY.map(([pic, title, words]) => `<li><svg class="orch-why-pic" viewBox="0 0 64 48" aria-hidden="true">${ORCH_PIC[pic]}</svg><div><strong>${title}</strong><span>${words}</span></div></li>`).join('')}</ul>
    <button type="button" class="icon-btn orch-guide-x" data-act="orch-guide-dismiss" aria-label="Hide why to use it" title="Hide">${ic('x', 16)}</button></section>`;
}
function orchStartersHTML() {
  return `<div class="orch-starters" id="orchStarters" ${orchGuideVisible() ? '' : 'hidden'}>${ORCH_STARTERS.map((x, i) => HOSTED && x.make === 'slides' ? '' :
    `<button type="button" class="orch-starter" data-act="orch-starter" data-i="${i}">${x.make ? ic('slides', 14) : ic('spark', 14)}${esc(x.label)}</button>`).join('')}</div>`;
}
function orchHowModelsLinkHTML() {
  return `<div class="orch-box-foot"><button type="button" class="orch-how-link" data-act="orch-how-models" aria-haspopup="dialog">${ic('hint', 14)}<span>How Autopilot works</span></button></div>`;
}
function orchHowModelsHTML() {
  return `<div class="orch-how-inner">
    <div class="orch-how-head">
      <h2 id="orchHowModelsTitle">How Autopilot works</h2>
      <button type="button" class="icon-btn orch-how-x" data-cancel aria-label="Close" title="Close">${ic('x', 16)}</button>
    </div>
    <div class="orch-how-body">
      <p>Autopilot uses your pick, else the first free model set for that kind in Settings → Models, else the Agent index's fastest free model within 5 points of the best.</p>
      <p>That agent checks whether a workflow fits, and can bring in other agents to work in parallel on bigger jobs.</p>
      <p>You can also choose a workflow or an agent yourself.</p>
      <p>If a model stops, Autopilot can carry on with another or wait until one is available.</p>
    </div>
    <footer><button type="button" class="btn primary" data-cancel>Close</button></footer>
  </div>`;
}
function orchHowModelsOpen(el) {
  if (ORCHSET.open) orchCloseSettings();
  const existing = $('#orchHowModelsDialog');
  if (existing) { if (!existing.open) existing.showModal(); return; }
  const dialog = document.createElement('dialog');
  dialog.id = 'orchHowModelsDialog';
  dialog.className = 'line-command-dialog orch-how-dialog';
  dialog.setAttribute('aria-labelledby', 'orchHowModelsTitle');
  dialog.innerHTML = orchHowModelsHTML();
  document.body.append(dialog);
  dialog.addEventListener('click', e => {
    if (e.target === dialog || e.target.closest?.('[data-cancel]')) dialog.close();
  });
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (el?.isConnected) el.focus();
  }, { once:true });
  dialog.showModal();
  $('footer [data-cancel]', dialog)?.focus();
}
function orchestratorHTML(p) {
  orchUseProject(p);
  queueMicrotask(() => loadOrchestrator(p, true));
  ORCHSET.open = false;
  const agentsShown = !HOSTED && orchAgentsShown();
  const agentsToggle = HOSTED ? '' : `<button type="button" class="btn sm ghost-b orch-agents-toggle" data-act="orch-agents-toggle" aria-controls="orchAgentsPanel" aria-expanded="${agentsShown}" title="${agentsShown ? 'Hide the agents panel' : 'Show the agents panel'}">${ic('panel', 15)}<span>Agents</span></button>`;
  return `<div class="orch-host" id="orchHost"><div class="orch-scroll" id="orchScroll"><div class="page orch-page${agentsShown ? '' : ' agents-hidden'}">
    <div class="orch-top"><h1>Orchestrator</h1><div class="orch-top-actions">${agentsToggle}<button type="button" class="btn sm ghost-b" data-act="orch-guide-show" aria-controls="orchGuide" ${orchGuideVisible() ? 'hidden' : ''}>Why use it</button>${(typeof statsAvailable === 'function' ? statsAvailable(p) : !HOSTED) ? '<button type="button" class="btn sm ghost-b" data-act="go-view" data-view="stats" data-focus-id="statsRecord">Agent record</button>' : ''}</div></div>
    <div class="orch-layout">
      <div class="orch-main">
        <div class="orch-start">${orchGuideHTML()}
        <div class="orch-box-wrap"><div id="orchBox">${orchBoxHTML(p)}</div>${HOSTED ? '' : `<div class="orch-set-anchor"><div class="orch-set-panel" id="orchSetPanel" role="dialog" aria-label="Orchestrator settings" hidden></div></div><div class="orch-under"><div id="orchHint" aria-live="polite">${orchHintHTML()}</div>${orchHowModelsLinkHTML()}</div>`}</div>${HOSTED ? '' : orchStartersHTML()}</div>
        <div id="orchSessions">${orchSessionsHTML(p)}</div>
        <div id="orchTools">${orchToolsHTML()}</div>
      </div>
      ${HOSTED ? '' : `<aside class="orch-side" id="orchAgentsPanel" aria-labelledby="orchAgentsTitle"${agentsShown ? '' : ' hidden'}><div id="orchAgents">${orchAgentsHTML(p)}</div></aside>`}
    </div>
  </div></div><section class="lp-browser" id="lpBrowser" hidden aria-label="Embedded browser"></section></div>`;
}

// ---------- The box: the job, the agent that orchestrates ----------
// The tab keeps draft metadata in sessionStorage. Keep unsent file bytes locally too:
// a blob URL belongs to one document and cannot be reused after a trip to a Canvas.
let orchDraftDB, orchDraftSession;
const orchFileWrites = new Set();
function orchFileSession() {
  if (orchDraftSession !== undefined) return orchDraftSession;
  // A session cookie is shared by this browser's windows, including a tab
  // currently showing a Canvas. Protect every draft from that browser session.
  const name = 'penecho-draft-session', read = () => document.cookie?.split('; ').find(c => c.startsWith(name + '='))?.slice(name.length + 1);
  try {
    if (!read()) document.cookie = `${name}=${orchRequestId()}; Path=/projects.html; SameSite=Strict`;
    return orchDraftSession = read() || '';
  } catch { return orchDraftSession = ''; }
}
