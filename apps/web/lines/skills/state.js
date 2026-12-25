// Skills and workflows: what is loaded and chosen.
// Skills (skills.js on the server) & Workflows (workflows.js on the server):
// Stage-grouped Skills, unified Helpers navigation (Schedules / Challengers / Skills / Workflows),
// the + panel tabs (Challengers, Skills, Workflows), and the Workflows page + editor.
const SKL = { list:null, sig:'', missing:0, canRun:true, loaded:false, error:'', at:0, promise:null, draft:null, busy:false, query:'', kind:'all', searchIds:null, searchQ:'', searchTimer:0, searchSeq:0 };
const SKL_MOST = 5;
const WF_RULES_DEFAULT = {
  enabled:true,
  reviewSteps:true,
  autoFix:'p0p1',
  differentReviewer:true,
  switchOnLimit:true,
  autoSteps:true,
  nextFromFindings:true,
  checkUpdates:true,
  showSteps:true,
  showHelpers:true,
  showTrail:true,
  allowChange:true,
};
// The six Agent index kinds in its tab order, then the extra roles workflows use. Role ids never change; only the names shown do.
const WF_BUILTIN_ROLES = [
  ['planning', 'Plan'],
  ['research', 'Research'],
  ['design', 'Design'],
  ['coding', 'Build'],
  ['review', 'Check'],
  ['writing', 'Write'],
  ['data', 'Data'],
  ['second-opinion', 'Challenger'],
];
const WF_CHALLENGER_FILE = /^(?:challengers|second-opinions)\/[^/]+\.md$/i;
const wfChallengerIds = step => [...new Set([step.challengers, step.secondOpinions].flatMap(ids => Array.isArray(ids) ? ids : []))];
const wfRoleId = role => role === 'challenger' ? 'second-opinion' : role;
const WF_LICENSES = ['', 'MIT', 'Apache-2.0', 'CC-BY-4.0', 'CC0-1.0'];
const WF = {
  list:[],
  rules:{ ...WF_RULES_DEFAULT },
  roles:{},
  roleTimes:{},
  roleFallback:{},
  customRoles:[],
  roleNames:Object.fromEntries(WF_BUILTIN_ROLES),
  stepAgents:{},
  shownToAgent:0,
  limits:{ most:16, chars:4000 },
  sig:'',
  canRun:true,
  loaded:false,
  unavailable:false,
  error:'',
  at:0,
  promise:null,
  busy:false,
  tab:'yours',
  editId:'',
  editTab:'steps',
  editRaw:false,
  detail:null,
  detailLoading:'',
  draft:null,
  fieldErrors:[],
  updatesCheckedAt:0,
  lineOverrides:new Map(),
};

const skillsHere = () => !(typeof HOSTED !== 'undefined' && HOSTED) && SKL.canRun;
const workflowsHere = () => !(typeof HOSTED !== 'undefined' && HOSTED) && WF.canRun;
const skillById = id => (SKL.list || []).find(s => s.id === id) || null;
const workflowById = id => (WF.list || []).find(w => w.id === id) || null;
const CREATE_WORKFLOW_ID = 'create-workflow';
function workflowName(id, tr) {
  return tr(workflowById(id)?.name || (id === CREATE_WORKFLOW_ID ? 'Create workflow' : id === 'none' ? 'Off' : id));
}
const boxSkills = c => (Array.isArray(c?.flags?.skills) ? c.flags.skills.filter(x => x && x.id && x.name) : []);
const skillNames = list => list.map(x => skillById(x.id)?.name || x.name).join(', ');
const skillsBody = list => (Array.isArray(list) && list.length ? { skills:list.map(x => x.id || x.name).filter(Boolean) } : {});
function syncBoxSkills() {
  if (!SKL.loaded || !S?.comp) return;
  let changed = false;
  for (const [key, c] of Object.entries(S.comp)) {
    const cur = boxSkills(c);
    if (!cur.length) continue;
    const next = cur.map(x => { const live = skillById(x.id); return live && !live.always ? { id:live.id, name:live.name } : null; }).filter(Boolean);
    if (next.length !== cur.length || next.some((x, i) => x.name !== cur[i].name)) {
      if (next.length) c.flags.skills = next; else delete c.flags.skills;
      changed = true;
      const form = skillForm(key);
      if (form && typeof syncComposer === 'function') syncComposer(form, { quiet:true });
    }
  }
  if (changed && typeof rememberBoxes === 'function') rememberBoxes();
}
function takeSkills(answer) {
  SKL.list = Array.isArray(answer?.skills) ? answer.skills : [];
  SKL.sig = JSON.stringify(SKL.list);
  SKL.missing = Number(answer?.missing) || 0;
  SKL.canRun = answer?.canRun !== false;
  SKL.loaded = true; SKL.at = Date.now(); SKL.error = '';
  syncBoxSkills();
}
function loadSkills({ force = false, maxAge = 30000 } = {}) {
  if (!skillsHere()) return Promise.resolve([]);
  if (SKL.promise) return SKL.promise;
  if (!force && SKL.loaded && Date.now() - SKL.at < maxAge) return Promise.resolve(SKL.list);
  SKL.promise = api('/skills').then(answer => { takeSkills(answer); return SKL.list; }, error => {
    if (error.status === 404) SKL.canRun = false;
    SKL.error = error.message; SKL.at = Date.now();
    return SKL.list || [];
  }).finally(() => { SKL.promise = null; });
  return SKL.promise;
}
function wfAllRoles() {
  const custom = (Array.isArray(WF.customRoles) ? WF.customRoles : []).filter(r => r && r.id).map(r => [r.id, r.name || r.id]);
  const seen = new Set(WF_BUILTIN_ROLES.map(([id]) => id));
  return [...WF_BUILTIN_ROLES, ...custom.filter(([id]) => !seen.has(id))];
}
function wfRoleLabel(id) {
  if (!id) return '';
  id = wfRoleId(id);
  if (id === 'second-opinion') return 'Challenger';
  if (WF.roleNames && WF.roleNames[id]) return WF.roleNames[id];
  const hit = wfAllRoles().find(([k]) => k === id);
  return hit ? hit[1] : id;
}
function wfEnabledList() {
  return (WF.list || []).filter(w => w && w.enabled !== false && w.valid !== false);
}
function wfSourceLabel(w) {
  if (!w) return '';
  if (w.source === 'shipped') return 'PenEcho';
  if (w.source === 'market') return 'Market';
  return 'Yours';
}
function takeWorkflows(answer) {
  if (!answer || typeof answer !== 'object') return;
  if (Array.isArray(answer.workflows)) WF.list = answer.workflows;
  if (answer.rules && typeof answer.rules === 'object') WF.rules = { ...WF_RULES_DEFAULT, ...answer.rules };
  if (answer.roles && typeof answer.roles === 'object') WF.roles = { ...answer.roles };
  if (answer.roleTimes && typeof answer.roleTimes === 'object') WF.roleTimes = { ...answer.roleTimes };
  if (answer.roleFallback && typeof answer.roleFallback === 'object') WF.roleFallback = { ...answer.roleFallback };
  if (Array.isArray(answer.customRoles)) WF.customRoles = answer.customRoles.filter(r => r && r.id);
  if (answer.roleNames && typeof answer.roleNames === 'object') WF.roleNames = { ...Object.fromEntries(WF_BUILTIN_ROLES), ...answer.roleNames };
  if (answer.stepAgents && typeof answer.stepAgents === 'object') WF.stepAgents = { ...answer.stepAgents };
  if (Number.isFinite(Number(answer.shownToAgent))) WF.shownToAgent = Number(answer.shownToAgent);
  else WF.shownToAgent = Math.min(wfEnabledList().length, WF.limits.most);
  if (answer.limits && typeof answer.limits === 'object') WF.limits = { most:Number(answer.limits.most) || 16, chars:Number(answer.limits.chars) || 4000 };
  if (answer.canRun === false) WF.canRun = false;
  else if (answer.canRun === true) WF.canRun = true;
  WF.loaded = true; WF.unavailable = false; WF.at = Date.now(); WF.error = '';
  WF.sig = JSON.stringify({ list:WF.list, rules:WF.rules, roles:WF.roles, customRoles:WF.customRoles });
  if (typeof qsPaintAutoStrip === 'function' && $('#qsAutoStrip')) qsPaintAutoStrip();
  if (typeof lineBoxResetAll === 'function') lineBoxResetAll();
  if (typeof $$ === 'function' && typeof syncComposer === 'function') {
    for (const f of $$('.composer')) {
      if (f.dataset.on !== 'quick-start' && f.dataset.on !== 'orchestrator') syncComposer(f, { quiet:true });
    }
  }
  if (typeof settingsUp === 'function' && settingsUp() && typeof sysTabNow === 'function' && (sysTabNow() === 'workflows' || sysTabNow() === 'models') && typeof settingsRender === 'function') settingsRender();
  if (S?.route?.view === 'line' && typeof paintLineLifecycle === 'function' && typeof project === 'function' && typeof lineById === 'function') {
    const p = project(), l = p && lineById(p, S.route.line);
    if (p && l) paintLineLifecycle(p, l);
  }
}
function loadWorkflows({ force = false, maxAge = 30000 } = {}) {
  if (!workflowsHere()) return Promise.resolve([]);
  if (WF.promise) return WF.promise;
  if (!force && WF.loaded && Date.now() - WF.at < maxAge) return Promise.resolve(WF.list);
  WF.promise = api('/workflows').then(answer => { takeWorkflows(answer); return WF.list; }, error => {
    WF.loaded = true;
    WF.at = Date.now();
    // Degrade quietly when the server's /workflows routes are not yet present.
    if (error?.status === 404 || error?.status === 501 || error?.offline) {
      WF.unavailable = true;
      WF.error = '';
    } else {
      WF.error = error?.message || '';
    }
    return WF.list || [];
  }).finally(() => { WF.promise = null; });
  return WF.promise;
}
function wfCheckUpdates() {
  if (!workflowsHere() || WF.unavailable || WF.rules.checkUpdates === false || Date.now() - WF.updatesCheckedAt < 60000) return;
  if (!(WF.list || []).some(w => w.source === 'market' && !w.customised)) return;
  WF.updatesCheckedAt = Date.now();
  api('/workflows/updates').then(res => {
    const list = Array.isArray(res?.updates) ? res.updates : [];
    if (!list.length) return;
    let changed = false;
    for (const u of list) {
      const hit = workflowById(u.id || u.slug);
      if (hit && u.version && hit.update?.version !== u.version) {
        hit.update = { version:u.version };
        changed = true;
      }
    }
    if (changed && workflowsPageUp() && typeof render === 'function') render();
  }).catch(() => { /* Quiet fallback when updates route is unavailable. */ });
}
const wfLineKey = (p, l) => `${p?.id || ''}:${l?.slug || l?.id || ''}`;
function wfLineEnabled(p, l) {
  if (WF.rules?.enabled === false) return false;
  if (l) {
    const k = wfLineKey(p, l);
    if (WF.lineOverrides.has(k)) return Boolean(WF.lineOverrides.get(k));
    if (l.workflows === false || l.workflows === 'off') return false;
    if (l.workflows === true || l.workflows === 'on') return true;
  }
  return true;
}
function workflowBoxLine(form, c) {
  const box = c || (form?.dataset?.comp && typeof comp === 'function' ? comp(form.dataset.comp) : null);
  const p = typeof project === 'function' ? project() : null;
  const topicId = box?.flags?.topic || (form?.dataset?.on === 'step' && S?.route?.view === 'line' ? S.route.line : '');
  const l = p && topicId && typeof lineById === 'function' ? lineById(p, topicId) : null;
  return { p, l, box };
}
function workflowsPickable(form, c) {
  if (!workflowsHere() || WF.rules?.enabled === false) return false;
  const inCanvasSidebar = typeof EMBED !== 'undefined' && Boolean(EMBED && !EMBED.rail);
  if (inCanvasSidebar) {
    const { p, l } = workflowBoxLine(form, c);
    if (!wfLineEnabled(p, l)) return false;
  }
  return true;
}
async function setLineWorkflowsEnabled(p, l, enabled) {
  const next = Boolean(enabled);
  if (!p || !l) return;
  const k = wfLineKey(p, l);
  WF.lineOverrides.set(k, next);
  l.workflows = next;
  if (typeof isSaving === 'function' && isSaving(l.id)) return;
  try {
    await api(`${pathFor(p.id)}/topics/${encodeURIComponent(l.slug || l.id)}/workflows`, { method:'POST', body:{ enabled:next } });
  } catch { /* Also sent on the next message body; degrade quietly if route is not yet present. */ }
}
function wfStripChipHTML({ on, pickedId = '', toggleAct, clearAct, pickAct, scope = 'this task' }) {
  const tr = typeof linesT === 'function' ? linesT : v => v;
  if (on && pickedId) {
    const name = workflowName(pickedId, tr);
    return `<span class="pa-chip is-toggle wf-chip is-on is-picked"><button type="button" class="wf-chip-main" data-act="${pickAct}" title="${esc(tr('Change workflow'))}">${ic('workflow', 13)}<span data-no-i18n>${esc(name)}</span></button><button type="button" class="pa-chip-x" data-act="${clearAct}" aria-label="${esc(tr('Let the agent choose a workflow'))}" title="${esc(tr('Let the agent choose'))}">${ic('x', 11)}</button></span>`;
  }
  const title = on ? `Workflows on: the agent picks the fitting workflow. Click to turn off for ${scope}` : `Click to turn on Workflows for ${scope}`;
  return `<button type="button" class="pa-chip is-toggle wf-chip${on ? ' is-on' : ''}" data-act="${toggleAct}" aria-pressed="${on}" title="${esc(tr(title))}">${ic('workflow', 13)}<span>${esc(tr('Workflows'))}${on ? ` · ${esc(tr('Auto'))}` : ''}</span></button>`;
}
function setBoxWorkflow(key, wfId) {
  const c = comp(key);
  const live = skillForm(key);
  const id = String(wfId || '').trim();
  if (id && !workflowsPickable(live, c)) {
    delete c.flags.workflow;
    if (typeof rememberBoxes === 'function') rememberBoxes();
    if (live && typeof syncComposer === 'function') syncComposer(live);
    return;
  }
  if (id) c.flags.workflow = id;
  else delete c.flags.workflow;
  if (id && typeof c.flags.workflows === 'boolean') c.flags.workflows = true;
  if (key === (typeof QS_KEY === 'string' ? QS_KEY : 'quick-start') && typeof QS !== 'undefined' && id) {
    QS.wfOverride = true;
    c.flags.workflows = true;
  }
  const inCanvasSidebar = typeof EMBED !== 'undefined' && Boolean(EMBED && !EMBED.rail);
  if (!inCanvasSidebar && id) {
    const { p, l } = workflowBoxLine(live, c);
    if (p && l && !wfLineEnabled(p, l)) void setLineWorkflowsEnabled(p, l, true);
  }
  if (typeof rememberBoxes === 'function') rememberBoxes();
  if (live) {
    if (typeof syncComposer === 'function') syncComposer(live);
    if (typeof qsRefreshAddPanel === 'function' && live.closest?.('.qs-dock, #qsRoot') && $('#qsAdd')) qsRefreshAddPanel(live, { force:true });
    $('.cmp-input', live)?.focus({ preventScroll:true });
  }
}
function workflowPlusItems(form, anchor) {
  if (!workflowsHere() || !form || form.dataset.sharedNote === '1' || form.dataset.on === 'markup') return [];
  void loadWorkflows({ maxAge:5000 });
  if (!workflowsPickable(form)) return [];
  const picked = String(comp(form.dataset.comp)?.flags?.workflow || '');
  return [{ label:'Workflow', icon:'workflow', on:Boolean(picked), fn:() => setTimeout(() => openWorkflowMenu(anchor, form), 0) }];
}
async function openWorkflowMenu(anchor, form) {
  const key = form?.dataset?.comp; if (!key) return;
  const inCanvasSidebar = typeof EMBED !== 'undefined' && Boolean(EMBED && !EMBED.rail);
  if (!WF.loaded || WF.promise || Date.now() - WF.at >= 5000) await loadWorkflows({ maxAge:5000 });
  const live = skillForm(key) || form;
  if (!anchor?.isConnected) anchor = live.querySelector?.('.cmp-plus, [data-act="qs-plus"]') || live;
  if (!anchor?.isConnected || !workflowsHere()) return;
  if (!workflowsPickable(live)) {
    if (typeof toast === 'function') toast('Workflows are turned off.');
    if (typeof syncComposer === 'function') syncComposer(live, { quiet:true });
    return;
  }
  const picked = String(comp(key)?.flags?.workflow || '');
  const list = wfEnabledList();
  openMenu(anchor, [
    { head:'Workflow for this request' },
    { label:inCanvasSidebar ? 'No workflow' : 'Let the agent choose', on:!picked, fn:() => setBoxWorkflow(key, '') },
    ...(list.length ? [{ sep:true }, ...list.map(w => ({ label:w.name, on:picked === w.id, fn:() => setBoxWorkflow(key, picked === w.id ? '' : w.id) }))] : []),
    ...(typeof EMBED !== 'undefined' && EMBED ? [] : [{ sep:true }, { label:'Manage workflows', icon:'gear', fn:() => openWorkflows() }]),
  ], { className:'chl-menu wf-pick-menu' });
}
function workflowChipHTML(c, form = null, { showAuto = false } = {}) {
  const picked = c?.flags?.workflows === false ? '' : String(c?.flags?.workflow || '').trim();
  if ((!picked && !showAuto) || !workflowsPickable(form, c)) return '';
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const name = picked ? workflowName(picked, tr) : tr(c?.flags?.workflows === false ? 'Off' : 'Auto');
  return `<div class="cmp-chl cmp-wf"><button type="button" class="cmp-chl-open" data-act="wf-pick" title="${esc(tr('Change workflow'))}">${ic('workflow', 14)}<strong>${esc(tr('Workflow'))}</strong><span data-no-i18n>${esc(name)}</span></button>${picked ? `<button type="button" class="icon-btn tiny" data-act="wf-clear" aria-label="${esc(tr('Remove workflow'))}" title="${esc(tr('Remove'))}">${ic('x', 14)}</button>` : ''}</div>`;
}
function workflowTagHTML(s) {
  if (s?.kind !== 'ask' || !workflowsHere()) return '';
  const picked = String(s?.workflowPick || '').trim();
  const low = picked.toLowerCase();
  if (!picked || low === 'none' || low === 'auto' || low === 'off') return '';
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const name = workflowName(picked, tr);
  const inner = `${ic('workflow', 14)}<span>${esc(tr('Workflow'))} · <b data-no-i18n>${esc(name)}</b></span>`;
  return `<span class="lp-make-tag lp-chl-tag is-still" title="${esc(tr('Workflow for this request'))}">${inner}</span>`;
}
