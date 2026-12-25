// Personal agent (personal.js on the server): its page next to Skills and Second opinions, the first-run setup,
// and its marks on Home, the New page and a Line (Answered for you cards, Suggested choices, Your taste "Not a problem").
// Routes: /api/lines/personal… and /api/lines/projects/:pid/lines/:slug/personal… (contract: personal-agent-api.md).
const PA = {
  prof:null, sig:'', loaded:false, at:0, promise:null, error:'', missing:false, busy:false,
  tab:'taste', edit:'', adding:false, addingAlways:false, review:null,
  lines:new Map(), openWhy:new Set(), change:null, nap:new Set(), newOff:false, setup:null,
};
const PA_LEVELS = [['suggest', 'Suggest'], ['routine', 'Answer routine'], ['all', 'Answer all it can']];
const PA_FACETS = [['taste', 'Taste'], ['habits', 'Habits'], ['needs', 'Requirements']];
const PA_SCOPES = [['once', 'Just this once'], ['project', 'Only this project'], ['rule', 'Change my rule']];
const paHosted = () => typeof HOSTED !== 'undefined' && Boolean(HOSTED);
const paEmbed = () => typeof EMBED !== 'undefined' && Boolean(EMBED);
// Shown only once the server said it has a Personal agent (Cloud answers available:false; an older server 404s).
const paShown = () => !paHosted() && PA.loaded && PA.prof?.available === true;
const paY = (cls = '') => `<span class="pa-y${cls ? ` ${cls}` : ''}" aria-hidden="true">Y</span>`;
const paTr = el => { if (el && typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(el); };
const paPlural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const paRules = () => (Array.isArray(PA.prof?.rules) ? PA.prof.rules : []);
const paRuleById = id => paRules().find(r => r.id === id) || null;
// Same test the server uses to pick a task's preferences; a learned rule that faded (active:false) is not sent, so it does not count.
const paApplies = (r, pid) => r.active !== false && (!r.project || r.project === pid) && !(Array.isArray(r.except) && pid && r.except.includes(pid));
const paNeedsSetup = () => paShown() && !PA.prof.setUp && !PA.prof.skipped;
const paProjectName = id => (typeof S !== 'undefined' && (S.projects || []).find(x => x.id === id)?.name) || (typeof project === 'function' && project(id)?.name) || '';
const paWhen = at => { const t = Date.parse(at || ''); if (!t) return ''; const d = new Date(t); return d.toDateString() === new Date().toDateString() ? d.toTimeString().slice(0, 5) : d.toLocaleDateString(undefined, { month:'short', day:'numeric' }); };

// ---------- Loading ----------
function paTake(answer) {
  if (!answer || typeof answer !== 'object') return;
  PA.prof = answer; PA.loaded = true; PA.at = Date.now(); PA.error = ''; PA.missing = false;
  const sig = JSON.stringify(answer);
  if (sig === PA.sig) return;
  PA.sig = sig;
  paRepaint();
}
function loadPersonal({ force = false, maxAge = 30000 } = {}) {
  if (paHosted() || typeof api !== 'function') return Promise.resolve(null);
  if (PA.promise) return PA.promise;
  if (!force && PA.at && Date.now() - PA.at < maxAge) return Promise.resolve(PA.prof);
  PA.promise = api('/personal').then(answer => { paTake(answer); return PA.prof; }, error => {
    PA.error = error.message; PA.at = Date.now(); PA.missing = error.status === 404;
    if (!PA.loaded) { PA.loaded = true; PA.prof = { available:false }; }
    return PA.prof;
  }).finally(() => { PA.promise = null; });
  return PA.promise;
}
async function paCall(path, opts, { quiet = false } = {}) {
  try {
    const answer = await api(path, opts);
    return answer;
  } catch (error) {
    if (!quiet && typeof toast === 'function') toast(error.message);
    throw error;
  }
}
const paSave = async (path, opts) => { const answer = await paCall(path, opts); paTake(answer); return answer; };

// Everything that shows the profile repaints from PA in place; the page itself re-renders.
function paRepaint() {
  if (typeof document === 'undefined') return;
  if (personalPageUp()) personalRepaint();
  paPaintHome();
  paPaintNew();
  const p = typeof project === 'function' ? project() : null;
  if (p && S.route?.view === 'line') { const l = lineById(p, S.route.line); if (l) paPaintLine(p, l); }
  if (typeof renderRail === 'function' && PA.railSig !== paRailSig()) { PA.railSig = paRailSig(); renderRail(); }
  if (typeof renderProjbar === 'function' && personalPageUp()) renderProjbar();
}
const paRailSig = () => `${paShown()}:${(PA.prof?.pending || []).length > 0}`;

// ---------- Rail, top-bar tab and opening the page ----------
const personalPageUp = () => S.route?.view === 'personal' && !S.quickStart && !S.newPage && !S.shelfPage && !(typeof window !== 'undefined' && window.PenEchoCanvasShell?.active);
function paRailRowHTML(row, here) {
  if (!PA.loaded && !PA.promise) void loadPersonal();
  if (!paShown()) return '';
  const dot = (PA.prof.pending || []).length ? '<i class="pa-dot" aria-label="Learned something"></i>' : '';
  return row('open-personal', 'personal', 'Personal agent', here === 'personal').replace('</button>', `${dot}</button>`);
}
function openPersonal({ rule = '', edit = false } = {}) {
  if (typeof closeMenu === 'function') closeMenu();
  if (rule) {
    const r = paRuleById(rule);
    if (r) { PA.tab = r.facet || PA.tab; PA.edit = edit ? r.id : ''; PA.focusRule = r.id; if (edit) void paReviewAnswers(r, 'edit'); }
  }
  void loadPersonal({ force:true });
  if (personalPageUp()) { personalRepaint(); return; }
  if (S.cur) go({ view:'personal' });
  else if (S.projects?.[0] && typeof switchProject === 'function') void switchProject(S.projects[0].id, { route:{ view:'personal' } });
}
function refreshPersonalPage() {
  if (!personalPageUp() || PA.promise || PA.busy || PA.edit || PA.adding || Date.now() - PA.at < 8000) return;
  void loadPersonal({ force:true });
}
ACT['open-personal'] = () => openPersonal();

// ---------- The Personal agent page ----------
function personalRepaint() {
  if (!personalPageUp() || typeof render !== 'function') return;
  const scroller = $('.pa-page'), top = scroller?.scrollTop || 0, active = document.activeElement, id = active?.id || '';
  const caret = id && typeof active.selectionStart === 'number' ? active.selectionStart : null;
  render();
  const next = $('.pa-page'); if (next) next.scrollTop = top;
  const field = id && /^pa/.test(id) ? document.getElementById(id) : null;
  if (field) { field.focus({ preventScroll:true }); if (caret !== null && field.setSelectionRange) field.setSelectionRange(caret, caret); }
  if (PA.focusRule) {
    const row = $(`.pa-rule[data-rule="${CSS.escape(PA.focusRule)}"]`);
    if (row) { row.scrollIntoView({ block:'center' }); row.classList.add('is-flash'); setTimeout(() => row.classList.remove('is-flash'), 1600); $('textarea', row)?.focus(); }
    PA.focusRule = '';
  }
}
function personalPageHTML(p) {
  const shell = inner => `<div class="pa-page"><div class="pa-inner">${inner}</div></div>`;
  const empty = (words, button = '') => `<div class="sch-page"><div class="sch-empty"><span class="sch-empty-ic pa-empty-ic">${paY()}</span><h1>Personal agent</h1><p>${esc(words)}</p>${button}</div></div>`;
  if (paHosted()) return empty('Your Personal agent works in PenEcho on a computer.');
  if (!PA.loaded) { void loadPersonal().then(personalRepaint); return `<div class="sch-page"><div class="sch-loading" role="status"><span class="spin"></span><span>Loading…</span></div></div>`; }
  if (!paShown()) return empty(PA.missing ? 'This PenEcho has no Personal agent yet. Restart PenEcho after the update.' : PA.error || 'Your Personal agent works in PenEcho on a computer.', PA.error ? '<button type="button" class="btn primary" data-act="pa-reload">Try again</button>' : '');
  const prof = PA.prof;
  return shell(`
    <header class="pa-hero">
      <span class="pa-y is-lg" aria-hidden="true">Y</span>
      <div class="pa-hero-words"><h1>Personal agent</h1><p>Answers for you the way you would, and checks work with your eyes.</p></div>
      <div class="pa-level" role="radiogroup" aria-label="How much it answers">${PA_LEVELS.map(([id, label]) => `<button type="button" role="radio" aria-checked="${prof.level === id}" class="${prof.level === id ? 'on' : ''}" data-act="pa-level" data-level="${id}">${esc(label)}</button>`).join('')}</div>
    </header>
    ${prof.setUp ? '' : paSetupPromptHTML('page')}
    <div class="pa-cols">
      <div class="pa-col">
        ${paKnowsHTML(p)}
        ${paSettingsHTML()}
      </div>
      <div class="pa-col">
        ${paPendingHTML()}
        ${paWeekHTML()}
        ${paRecentHTML()}
        ${paAlwaysHTML()}
      </div>
    </div>`);
}
function paKnowsHTML(p) {
  const rules = paRules(), list = rules.filter(r => (r.facet || 'taste') === PA.tab);
  const pinnedFirst = [...list].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  const tabs = `<div class="pa-tabs" role="tablist">${PA_FACETS.map(([id, label]) => `<button type="button" role="tab" aria-selected="${PA.tab === id}" class="${PA.tab === id ? 'on' : ''}" data-act="pa-tab" data-tab="${id}">${esc(label)}</button>`).join('')}</div>`;
  const add = PA.adding ? `<form class="pa-add" id="paAddForm">
      <textarea id="paAddText" rows="2" maxlength="400" placeholder="${esc(PA.tab === 'taste' ? 'Slate surfaces with blue buttons' : PA.tab === 'habits' ? 'Write tests before the fix' : 'Pages must work on a phone')}" aria-label="New rule"></textarea>
      <div class="pa-add-row">${paScopeSelectHTML('paAddScope', '', p)}<span class="pa-grow"></span><button type="button" class="btn sm" data-act="pa-add-cancel">Cancel</button><button type="submit" class="btn sm primary">Add</button></div>
    </form>` : `<button type="button" class="btn sm pa-add-btn" data-act="pa-add">${ic('plus', 14)}<span>Add a rule</span></button>`;
  return `<section class="pa-card pa-knows" aria-label="What it knows about you">
    <header class="pa-card-head"><h2>What it knows about you</h2>${tabs}</header>
    ${PA.review ? paReviewHTML() : ''}
    <div class="pa-rules" role="list">${pinnedFirst.length ? pinnedFirst.map(r => paRuleHTML(r, p)).join('') : `<p class="pa-none">Nothing here yet.</p>`}</div>
    <div class="pa-card-foot">${add}</div>
  </section>`;
}
function paScopeLabel(r, p) {
  if (r.project) return r.project === p?.id ? 'Only this project' : `Only ${r.projectName || paProjectName(r.project) || 'one project'}`;
  if (p && Array.isArray(r.except) && r.except.includes(p.id)) return 'Not this project';
  return 'All projects';
}
function paScopeSelectHTML(id, value, p) {
  return `<select id="${id}" class="pa-select" aria-label="Where it applies"><option value=""${value ? '' : ' selected'}>All projects</option>${p ? `<option value="${esc(p.id)}"${value === p.id ? ' selected' : ''}>Only ${esc(p.name)}</option>` : ''}</select>`;
}
function paRuleHTML(r, p) {
  const src = r.source === 'learned' ? 'Learned' : r.source === 'setup' ? 'From setup' : 'You said';
  const sub = [src, r.source === 'setup' || /^setup$/i.test(r.from || '') ? '' : r.from, r.uses ? `Used ${paPlural(r.uses, 'time')}` : ''].filter(Boolean).join(' · ');
  if (PA.edit === r.id) {
    return `<div class="pa-rule is-edit" role="listitem" data-rule="${esc(r.id)}">${paY()}
      <form class="pa-rule-form" id="paEditForm" data-rule="${esc(r.id)}">
        <textarea id="paEditText" rows="2" maxlength="400" aria-label="Rule">${esc(r.text)}</textarea>
        <div class="pa-add-row">${paScopeSelectHTML('paEditScope', r.project || '', p)}<span class="pa-grow"></span><button type="button" class="btn sm" data-act="pa-edit-cancel">Cancel</button><button type="submit" class="btn sm primary">Save</button></div>
      </form>
    </div>`;
  }
  return `<div class="pa-rule" role="listitem" data-rule="${esc(r.id)}">${paY()}
    <div class="pa-rule-main">
      <button type="button" class="pa-rule-text" data-act="pa-edit" data-rule="${esc(r.id)}" title="Reword">${esc(r.text)}</button>
      <span class="pa-rule-sub">${esc(sub)}</span>
    </div>
    <div class="pa-rule-acts">
      <button type="button" class="pa-scope" data-act="pa-scope" data-rule="${esc(r.id)}" aria-haspopup="menu">${esc(paScopeLabel(r, p))}${ic('down', 12)}</button>
      <button type="button" class="pa-remove" data-act="pa-remove" data-rule="${esc(r.id)}">Remove</button>
    </div>
  </div>`;
}
// After rewording or removing a rule that answered before: the answers it gave, each one opening its Line.
function paReviewHTML() {
  const v = PA.review;
  const list = v.answers === null ? '<p class="pa-none">Loading…</p>'
    : v.answers.length ? `<ul class="pa-review-list">${v.answers.map(a => paAnswerRowHTML(a)).join('')}</ul>` : '<p class="pa-none">No answers to show.</p>';
  return `<div class="pa-review" role="region" aria-label="Answers this rule gave">
    <header><strong>${esc(v.removed ? `“${v.text}” answered these` : `This rule answered ${v.answers ? paPlural(v.answers.length, 'question') : 'these'}`)}</strong><button type="button" class="icon-btn tiny" data-act="pa-review-close" aria-label="Close" title="Close">${ic('x', 14)}</button></header>
    ${list}
  </div>`;
}
async function paReviewAnswers(r, mode) {
  if (!r?.uses) return null;
  PA.review = { ruleId:r.id, text:r.text, answers:null, removed:mode === 'removed' };
  if (personalPageUp()) personalRepaint();
  try {
    const answer = await api(`/personal/rules/${encodeURIComponent(r.id)}/answers`);
    if (PA.review?.ruleId === r.id) PA.review.answers = Array.isArray(answer?.answers) ? answer.answers : [];
  } catch { if (PA.review?.ruleId === r.id) PA.review.answers = []; }
  if (personalPageUp()) personalRepaint();
  return PA.review?.answers || [];
}
function paSettingsHTML() {
  const prof = PA.prof, agents = Array.isArray(prof.agents) ? prof.agents : [];
  return `<section class="pa-card pa-settings" aria-label="Settings">
    <div class="pa-set-row"><label for="paAgent">Answers with</label><select id="paAgent" class="pa-select"><option value=""${prof.agent ? '' : ' selected'}>Default agent</option>${agents.map(a => `<option value="${esc(a.id)}"${prof.agent === a.id ? ' selected' : ''}>${esc(a.name || a.id)}</option>`).join('')}</select></div>
    <div class="pa-set-row"><span id="paTasteLabel" title="Looks at what was made with your eyes before you do">Your taste check</span><button type="button" class="sch-switch" role="switch" aria-checked="${prof.tasteCheck !== false}" aria-labelledby="paTasteLabel" data-act="pa-taste"></button></div>
    <div class="pa-set-row"><span id="paSmartLabel" title="When you have many rules, picks the ones that fit the current task first">Pick preferences that fit the task</span><button type="button" class="sch-switch" role="switch" aria-checked="${prof.smartPreferences !== false}" aria-labelledby="paSmartLabel" data-act="pa-smart"></button></div>
    <div class="pa-set-row"><span>${prof.setUp ? `Set up ${esc(paWhen(prof.setUp))}` : 'Not set up yet'}</span><button type="button" class="btn sm" data-act="pa-setup">${prof.setUp ? 'Set up again' : 'Set up'}</button></div>
  </section>`;
}
function paPendingHTML() {
  const list = Array.isArray(PA.prof.pending) ? PA.prof.pending : [];
  if (!list.length) return '';
  return `<section class="pa-card pa-learned" aria-label="Learned this week">
    <header class="pa-card-head"><h2>Learned this week</h2><span class="pa-count-pill">${list.length}</span></header>
    <div class="pa-learned-list">${list.map(x => `<div class="pa-learn" data-pending="${esc(x.id)}">
      <strong>${esc(x.text)}</strong>
      ${x.kind === 'update' && x.before ? `<span class="pa-learn-was">Was: ${esc(x.before)}</span>` : ''}
      ${x.why ? `<span class="pa-learn-why">${esc(x.why)}</span>` : ''}
      <div class="pa-learn-acts"><button type="button" class="btn sm pa-keep" data-act="pa-pending" data-id="${esc(x.id)}" data-do="keep">Keep</button><button type="button" class="btn sm" data-act="pa-pending" data-id="${esc(x.id)}" data-do="project"${x.projectName ? ` title="${esc(x.projectName)}"` : ''}>Only this project</button><button type="button" class="btn sm" data-act="pa-pending" data-id="${esc(x.id)}" data-do="forget">Forget</button></div>
    </div>`).join('')}</div>
  </section>`;
}
function paWeekHTML() {
  const w = PA.prof.week || {};
  const tile = (n, words) => `<div class="pa-tile"><strong>${Number(n) || 0}</strong><span>${esc(words)}</span></div>`;
  return `<section class="pa-card" aria-label="This week">
    <header class="pa-card-head"><h2>This week</h2></header>
    <div class="pa-tiles">${tile((Number(w.answered) || 0) + (Number(w.changed) || 0), 'answered for you')}${tile(w.changed, 'changed by you')}${tile(w.asked, 'asked you')}</div>
  </section>`;
}
function paAnswerRowHTML(a) {
  const where = [a.title, a.workLabel].filter(Boolean).join(' · ');
  return `<li><button type="button" class="pa-ans-row" data-act="pa-open-answer" data-project="${esc(a.project || '')}" data-slug="${esc(a.slug || '')}" data-work="${esc(a.work || '')}" title="${esc(a.question || '')}">
    ${paY()}<span class="pa-ans-row-main"><strong>${esc(a.answer || '')}</strong><span>${esc(where)}</span></span>
    ${a.changed ? '<span class="pa-changed">Changed by you</span>' : '<span class="pa-open">Open</span>'}
  </button></li>`;
}
function paRecentHTML() {
  const list = (Array.isArray(PA.prof.answers) ? PA.prof.answers : []).slice(0, 8);
  return `<section class="pa-card" aria-label="Recent answers">
    <header class="pa-card-head"><h2>Recent answers</h2></header>
    ${list.length ? `<ul class="pa-ans-list">${list.map(paAnswerRowHTML).join('')}</ul>` : '<p class="pa-none">No answers yet.</p>'}
  </section>`;
}
function paAlwaysHTML() {
  const list = Array.isArray(PA.prof.always) ? PA.prof.always : [];
  const add = PA.addingAlways
    ? `<form class="pa-add pa-always-add" id="paAlwaysForm"><input id="paAlwaysText" type="text" maxlength="200" placeholder="Anything about prices" aria-label="Always ask me about"><button type="button" class="btn sm" data-act="pa-always-cancel">Cancel</button><button type="submit" class="btn sm primary">Add</button></form>`
    : `<button type="button" class="btn sm" data-act="pa-always-add">${ic('plus', 14)}<span>Add</span></button>`;
  return `<section class="pa-card" aria-label="Always yours">
    <header class="pa-card-head"><h2>Always yours</h2></header>
    <ul class="pa-always">${list.map(x => `<li>${ic('lock', 14)}<span>${esc(x.text)}</span>${x.builtIn ? '' : `<button type="button" class="icon-btn tiny" data-act="pa-always-remove" data-id="${esc(x.id)}" aria-label="${esc(`Remove ${x.text}`)}" title="Remove">${ic('x', 14)}</button>`}</li>`).join('')}</ul>
    <div class="pa-card-foot">${add}</div>
  </section>`;
}

// ---------- Page actions ----------
ACT['pa-reload'] = () => { PA.error = ''; void loadPersonal({ force:true }).then(personalRepaint); };
ACT['pa-tab'] = el => { PA.tab = el.dataset.tab || 'taste'; PA.adding = false; PA.edit = ''; personalRepaint(); };
ACT['pa-level'] = el => { const level = el.dataset.level; if (level && level !== PA.prof?.level) void paSave('/personal', { method:'PUT', body:{ level } }).catch(() => {}); };
ACT['pa-taste'] = el => {
  const on = el.getAttribute('aria-checked') !== 'true';
  el.setAttribute('aria-checked', String(on));
  void paSave('/personal', { method:'PUT', body:{ tasteCheck:on } }).catch(() => el.setAttribute('aria-checked', String(!on)));
};
ACT['pa-smart'] = el => {
  const on = el.getAttribute('aria-checked') !== 'true';
  el.setAttribute('aria-checked', String(on));
  void paSave('/personal', { method:'PUT', body:{ smartPreferences:on } }).catch(() => el.setAttribute('aria-checked', String(!on)));
};
ACT['pa-add'] = () => { PA.adding = true; PA.edit = ''; personalRepaint(); $('#paAddText')?.focus(); };
ACT['pa-add-cancel'] = () => { PA.adding = false; personalRepaint(); };
ACT['pa-edit'] = el => {
  const r = paRuleById(el.dataset.rule); if (!r) return;
  PA.edit = r.id; PA.adding = false; PA.focusRule = r.id;
  if (r.uses) void paReviewAnswers(r, 'edit'); else { PA.review = null; personalRepaint(); }
};
ACT['pa-edit-cancel'] = () => { PA.edit = ''; personalRepaint(); };
ACT['pa-review-close'] = () => { PA.review = null; personalRepaint(); };
ACT['pa-scope'] = el => {
  const r = paRuleById(el.dataset.rule), p = project(); if (!r) return;
  const set = body => paSave(`/personal/rules/${encodeURIComponent(r.id)}`, { method:'PATCH', body }).then(() => toast('Saved')).catch(() => {});
  openMenu(el, [
    { label:'All projects', on:!r.project && !(p && (r.except || []).includes(p.id)), fn:() => set({ project:'', except:[] }) },
    ...(p ? [{ label:`Only ${p.name}`, on:r.project === p.id, fn:() => set({ project:p.id, except:[] }) }] : []),
    ...(p && !r.project ? [{ label:`Not in ${p.name}`, on:(r.except || []).includes(p.id), fn:() => set({ project:'', except:[...new Set([...(r.except || []), p.id])] }) }] : []),
  ], { align:'right' });
};
ACT['pa-remove'] = el => {
  const r = paRuleById(el.dataset.rule); if (!r) return;
  // The answers it gave are read first: once the rule is gone the server no longer lists them.
  const run = async () => {
    let answers = [];
    if (r.uses) { try { const got = await api(`/personal/rules/${encodeURIComponent(r.id)}/answers`); answers = Array.isArray(got?.answers) ? got.answers : []; } catch { answers = []; } }
    if (PA.edit === r.id) PA.edit = '';
    PA.review = r.uses ? { ruleId:r.id, text:r.text, answers, removed:true } : (PA.review?.ruleId === r.id ? null : PA.review);
    await paSave(`/personal/rules/${encodeURIComponent(r.id)}`, { method:'DELETE' });
    toast('Rule removed');
    personalRepaint();
  };
  if (!r.uses) { void run().catch(() => {}); return; }
  challengerConfirm({ title:'Remove this rule?', name:r.text, words:`It answered ${paPlural(r.uses, 'question')}. After you remove it, they are listed here so you can open each one and change it.`, go:'Remove', run });
};
ACT['pa-pending'] = el => {
  const id = el.dataset.id, action = el.dataset.do; if (!id || !action) return;
  el.disabled = true;
  void paSave(`/personal/pending/${encodeURIComponent(id)}`, { method:'POST', body:{ action } })
    .then(() => toast(action === 'forget' ? 'Forgotten' : action === 'project' ? 'Kept for this project' : 'Kept'))
    .catch(() => { el.disabled = false; });
};
ACT['pa-always-add'] = () => { PA.addingAlways = true; personalRepaint(); $('#paAlwaysText')?.focus(); };
ACT['pa-always-cancel'] = () => { PA.addingAlways = false; personalRepaint(); };
ACT['pa-always-remove'] = el => { const id = el.dataset.id; if (id) void paSave(`/personal/always/${encodeURIComponent(id)}`, { method:'DELETE' }).catch(() => {}); };
ACT['pa-open-answer'] = el => paOpenLine(el.dataset.project, el.dataset.slug, el.dataset.work);
function paOpenLine(pid, slug, work) {
  if (!pid || !slug) return;
  const route = { view:'line', line:slug, ...(work ? { step:work } : {}) };
  if (S.cur === pid && typeof go === 'function') { go(route); return; }
  if (typeof switchProject === 'function') void switchProject(pid, { route });
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('submit', e => {
    const form = e.target;
    if (form?.id === 'paAddForm') {
      e.preventDefault();
      const text = $('#paAddText', form)?.value.trim(), scope = $('#paAddScope', form)?.value || '';
      if (!text) { $('#paAddText', form)?.focus(); return; }
      PA.adding = false;
      void paSave('/personal/rules', { method:'POST', body:{ facet:PA.tab, text, ...(scope ? { project:scope } : {}) } }).then(() => toast('Rule added')).catch(() => { PA.adding = true; });
    } else if (form?.id === 'paEditForm') {
      e.preventDefault();
      const r = paRuleById(form.dataset.rule); if (!r) return;
      const text = $('#paEditText', form)?.value.trim(), scope = $('#paEditScope', form)?.value || '';
      if (!text) { $('#paEditText', form)?.focus(); return; }
      const body = { ...(text !== r.text ? { text } : {}), ...(scope !== (r.project || '') ? { project:scope } : {}) };
      PA.edit = '';
      if (!Object.keys(body).length) { personalRepaint(); return; }
      void paSave(`/personal/rules/${encodeURIComponent(r.id)}`, { method:'PATCH', body }).then(() => toast('Rule saved')).catch(() => { PA.edit = r.id; });
    } else if (form?.id === 'paAlwaysForm') {
      e.preventDefault();
      const text = $('#paAlwaysText', form)?.value.trim(); if (!text) return;
      PA.addingAlways = false;
      void paSave('/personal/always', { method:'POST', body:{ text } }).catch(() => { PA.addingAlways = true; });
    }
  });
  document.addEventListener('change', e => {
    if (e.target?.id === 'paAgent') void paSave('/personal', { method:'PUT', body:{ agent:e.target.value } }).then(() => toast('Saved')).catch(() => {});
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && (e.target?.id === 'paEditText' || e.target?.id === 'paAddText')) { PA.edit = ''; PA.adding = false; personalRepaint(); }
    if (e.key === 'Enter' && !e.shiftKey && (e.target?.id === 'paEditText' || e.target?.id === 'paAddText')) { e.preventDefault(); e.target.form?.requestSubmit(); }
  });
}

// ---------- First-run setup ----------
function paSetupPromptHTML(where) {
  if (!paNeedsSetup()) return '';
  return `<div class="pa-prompt is-${where}" role="region" aria-label="Set up your Personal agent">
    ${paY()}<span class="pa-prompt-words"><strong>Set up your Personal agent</strong><span>Fewer questions stop for you.</span></span>
    <span class="pa-prompt-acts"><button type="button" class="btn sm" data-act="pa-skip">Skip</button><button type="button" class="btn sm primary" data-act="pa-setup">Set up</button></span>
  </div>`;
}
ACT['pa-skip'] = () => { void paSave('/personal', { method:'PUT', body:{ skipped:true } }).then(() => toast('You can set it up any time from Personal agent')).catch(() => {}); };
ACT['pa-setup'] = () => { void paStartSetup(); };
async function paStartSetup() {
  if (PA.setup?.dialog?.open) return;
  let data;
  try { data = await api('/personal/setup'); }
  catch (error) { toast(error.message); return; }
  const questions = Array.isArray(data?.questions) ? data.questions.filter(q => q && q.id && Array.isArray(q.options) && q.options.length) : [];
  const dialog = document.createElement('dialog');
  dialog.className = 'pa-setup';
  dialog.setAttribute('aria-labelledby', 'paSetupTitle');
  document.body.append(dialog);
  PA.setup = { dialog, data:{ why:data?.why || [], promises:data?.promises || [], questions }, step:0, answers:data?.picked && typeof data.picked === 'object' ? { ...data.picked } : {}, level:PA.prof?.level || 'routine', own:'', busy:false };
  dialog.addEventListener('close', () => { dialog.remove(); if (PA.setup?.dialog === dialog) PA.setup = null; });
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
  paPaintSetup();
  dialog.showModal();
  $('footer .btn.primary', dialog)?.focus({ preventScroll:true });
}
const PA_WHY = [
  'It answers routine questions the way you would, so fewer things stop for you.',
  'It adds your preferences to every task.',
  'It checks results against your taste before you look.',
];
const PA_PROMISES = [
  'Never answers about publishing, money, sign-ins, deleting or what gets built',
  'You can change any answer in one click',
  'It learns only what you Keep',
  'It stays on this computer',
];
function paSetupBodyHTML(st) {
  const qs = st.data.questions, last = qs.length + 1, dots = last + 1;
  const progress = `<div class="pa-progress" role="progressbar" aria-valuemin="1" aria-valuemax="${dots}" aria-valuenow="${st.step + 1}">${Array.from({ length:dots }, (_, i) => `<i class="${i <= st.step ? 'on' : ''}"></i>`).join('')}</div>`;
  const close = `<button type="button" class="icon-btn pa-setup-x" data-act="pa-setup-close" aria-label="Close" title="Close">${ic('x', 16)}</button>`;
  if (st.step === 0) {
    const why = st.data.why.length ? st.data.why : PA_WHY, promises = st.data.promises.length ? st.data.promises : PA_PROMISES;
    return `${close}<div class="pa-setup-hero">${paY('is-lg')}<h2 id="paSetupTitle">Your Personal agent</h2></div>
      <ul class="pa-why">${why.map(x => `<li>${ic('check', 15)}<span>${esc(x)}</span></li>`).join('')}</ul>
      <ul class="pa-promise">${promises.map(x => `<li>${ic('lock', 13)}<span>${esc(x)}</span></li>`).join('')}</ul>
      ${progress}
      <footer><button type="button" class="btn" data-act="pa-setup-close">Not now</button><button type="button" class="btn primary" data-act="pa-setup-next">Start</button></footer>`;
  }
  if (st.step <= qs.length) {
    const q = qs[st.step - 1], picked = st.answers[q.id], multi = Boolean(q.multi);
    const on = o => (multi ? Array.isArray(picked) && picked.includes(o.id) : picked === o.id);
    return `${close}<p class="pa-step-of">${st.step} of ${qs.length}</p><h2 id="paSetupTitle">${esc(q.text)}</h2>
      <div class="pa-choices${multi ? ' is-multi' : ''}" role="${multi ? 'group' : 'radiogroup'}" aria-label="${esc(q.text)}">${q.options.map(o => `<button type="button" class="pa-choice${on(o) ? ' on' : ''}" role="${multi ? 'checkbox' : 'radio'}" aria-checked="${on(o)}" data-act="pa-setup-pick" data-q="${esc(q.id)}" data-o="${esc(o.id)}"><span class="pa-choice-mark" aria-hidden="true">${on(o) ? ic('check', 13) : ''}</span><span>${esc(o.label)}</span></button>`).join('')}</div>
      ${progress}
      <footer><button type="button" class="btn" data-act="pa-setup-back">Back</button><button type="button" class="btn primary" data-act="pa-setup-next">Next</button></footer>`;
  }
  return `${close}<h2 id="paSetupTitle">How much should it answer?</h2>
    <div class="pa-choices" role="radiogroup" aria-label="How much it answers">${PA_LEVELS.map(([id, label]) => `<button type="button" class="pa-choice${st.level === id ? ' on' : ''}" role="radio" aria-checked="${st.level === id}" data-act="pa-setup-level" data-level="${id}"><span class="pa-choice-mark" aria-hidden="true">${st.level === id ? ic('check', 13) : ''}</span><span><strong>${esc(label)}</strong><small>${esc({ suggest:'It picks an answer, you send it', routine:'It answers what you always answer the same way', all:'It answers whenever it is quite sure' }[id])}</small></span></button>`).join('')}</div>
    <label class="pa-own"><span>Anything else it should know?</span><textarea id="paSetupOwn" rows="3" maxlength="1200" placeholder="One rule per line">${esc(st.own)}</textarea></label>
    <p class="command-error" id="paSetupError" role="alert" hidden></p>
    ${progress}
    <footer><button type="button" class="btn" data-act="pa-setup-back">Back</button><button type="button" class="btn primary" data-act="pa-setup-finish"${st.busy ? ' disabled' : ''}>Finish</button></footer>`;
}
function paPaintSetup() {
  const st = PA.setup; if (!st?.dialog) return;
  st.dialog.innerHTML = `<div class="pa-setup-in">${paSetupBodyHTML(st)}</div>`;
  paTr(st.dialog);
  ($('.pa-choice.on', st.dialog) || $('footer .btn.primary', st.dialog))?.focus({ preventScroll:true });
}
ACT['pa-setup-close'] = () => PA.setup?.dialog?.close();
ACT['pa-setup-back'] = () => { const st = PA.setup; if (!st) return; st.own = $('#paSetupOwn')?.value ?? st.own; st.step = Math.max(0, st.step - 1); paPaintSetup(); };
ACT['pa-setup-next'] = () => { const st = PA.setup; if (!st) return; st.step = Math.min(st.data.questions.length + 1, st.step + 1); paPaintSetup(); };
ACT['pa-setup-pick'] = el => {
  const st = PA.setup, q = st?.data.questions.find(x => x.id === el.dataset.q); if (!q) return;
  const o = el.dataset.o;
  if (q.multi) { const cur = Array.isArray(st.answers[q.id]) ? st.answers[q.id] : []; st.answers[q.id] = cur.includes(o) ? cur.filter(x => x !== o) : [...cur, o]; paPaintSetup(); return; }
  st.answers[q.id] = o;
  paPaintSetup();
  // A single choice moves on by itself, like a familiar survey; Back is there to change it.
  setTimeout(() => { if (PA.setup === st && st.answers[q.id] === o && st.data.questions[st.step - 1]?.id === q.id) ACT['pa-setup-next'](); }, 220);
};
ACT['pa-setup-level'] = el => { const st = PA.setup; if (!st) return; st.own = $('#paSetupOwn')?.value ?? st.own; st.level = el.dataset.level || 'routine'; paPaintSetup(); };
ACT['pa-setup-finish'] = async () => {
  const st = PA.setup; if (!st || st.busy) return;
  st.own = $('#paSetupOwn')?.value ?? st.own;
  const own = st.own.split('\n').map(x => x.trim()).filter(Boolean);
  st.busy = true; paPaintSetup();
  try {
    const answer = await api('/personal/setup', { method:'POST', body:{ answers:st.answers, level:st.level, ...(own.length ? { own } : {}) } });
    st.dialog.close();
    PA.tab = 'taste'; PA.review = null;
    paTake(answer);
    toast('Your Personal agent is set up');
    openPersonal();
  } catch (error) {
    st.busy = false; paPaintSetup();
    const e = $('#paSetupError'); if (e) { e.hidden = false; e.textContent = error.message; }
  }
};

// ---------- Home ----------
function paHomeHTML() {
  if (!PA.loaded && !PA.promise) void loadPersonal();
  if (!paShown()) return '';
  if (paNeedsSetup()) return paSetupPromptHTML('home');
  const w = PA.prof.week || {}, pending = Array.isArray(PA.prof.pending) ? PA.prof.pending : [];
  const parts = [];
  const n = (Number(w.answered) || 0) + (Number(w.changed) || 0), m = Number(w.changed) || 0;
  if (n > 0) parts.push(`<button type="button" class="pa-home-line" data-act="open-personal">${paY()}<span>Your Personal agent answered <strong>${paPlural(n, 'question')}</strong> this week${m ? ` · ${m} changed by you` : ''}</span></button>`);
  if (pending.length) parts.push(`<div class="pa-home-line is-keep">${parts.length ? '' : paY()}<span>Keep ${paPlural(pending.length, 'thing')} it learned?</span><button type="button" class="btn sm pa-violet-ghost" data-act="open-personal">Review</button></div>`);
  return parts.length ? `<div class="pa-home">${parts.join('')}</div>` : '';
}
function paPaintHome() {
  const host = typeof document !== 'undefined' && $('#hmPersonal'); if (!host) return;
  const html = paHomeHTML();
  if (host.dataset.h === html) return;
  host.dataset.h = html; host.innerHTML = html; paTr(host);
}

// ---------- New page: the chip (a toggle for this task only) and the setup prompt ----------
// Same words as the server's looksVisual (service.js VISUAL_WORDS).
const PA_VISUAL_WORDS = /\b(?:ui|ux|page|pages|screen|screens|layout|design|redesign|mockup|prototype|landing|website|web\s?site|slides?|deck|dashboard|styles?|css|button|icons?|colou?rs?|fonts?|theme|logo|poster|banner)\b|页面|界面|设计|布局|原型|样式|幻灯片|按钮|图标|颜色|配色|海报/i;
function paNewChipHTML() {
  if (!paShown()) return '';
  const pid = typeof qsSelectedProject === 'function' ? qsSelectedProject()?.id || '' : '';
  const rules = paRules().filter(r => paApplies(r, pid)), n = rules.length;
  if (!n) return '';
  // "Your taste" only when the taste check will run: design-like work (the server's looksVisual), the check on, and taste rules.
  const c = typeof comp === 'function' && typeof QS_KEY !== 'undefined' ? comp(QS_KEY) : null;
  const visual = Boolean(c?.flags?.make?.kind) || PA_VISUAL_WORDS.test(String(c?.text || ''));
  const taste = visual && PA.prof?.tasteCheck !== false && rules.some(r => r.facet === 'taste');
  return paToggleChipHTML(!PA.newOff, taste, n, 'pa-new-toggle', 'this task');
}
// The preferences chip is a toggle: click to use or skip them. It is not one of the filled-in helpers, so the strip's Clear leaves it alone.
function paToggleChipHTML(on, taste, n, act, scope) {
  const label = taste ? `Your taste + ${paPlural(n, 'preference')}` : `Your ${paPlural(n, 'preference')}`;
  const title = on ? `Click to go without your preferences for ${scope}` : `Click to use your preferences for ${scope}`;
  return `<button type="button" class="pa-chip is-toggle${on ? ' is-on' : ''}" data-act="${act}" aria-pressed="${on}" title="${title}">${paY('is-sm')}<span>${label}</span></button>`;
}
function paNewHTML() {
  const html = paNewChipHTML();
  return `<div class="pa-new" id="paNew"${html ? '' : ' hidden'}>${html}</div>`;
}
function paHasNewAutoHost() {
  const strip = $('#qsAutoStrip'), inline = $('#qsAutoInline');
  return Boolean((strip && !strip.hidden) || (inline && !inline.hidden));
}
function paSyncNewHost() {
  const host = typeof document !== 'undefined' && $('#paNew'); if (!host) return;
  const html = paHasNewAutoHost() ? '' : paNewChipHTML();
  host.hidden = !html;
  if (host.dataset.h !== html) { host.dataset.h = html; host.innerHTML = html; paTr(host); }
}
function paNewSetupHTML() { return `<div class="pa-new-setup" id="paNewSetup">${paSetupPromptHTML('new')}</div>`; }
function paPaintNew() {
  if (typeof document === 'undefined') return;
  // With the Autopilot strip/inline showing, the chip sits among its helpers (quick-line.js); otherwise on its own row.
  if (paHasNewAutoHost() && typeof qsPaintAutoStrip === 'function') qsPaintAutoStrip();
  else paSyncNewHost();
  const setup = $('#paNewSetup');
  if (setup) { const html = paSetupPromptHTML('new'); if (setup.dataset.h !== html) { setup.dataset.h = html; setup.innerHTML = html; paTr(setup); } }
}
// Read once per send by the New page: personal:false goes with that one task, then the chip comes back.
function paCreateBody() {
  if (!PA.newOff) return {};
  PA.newOff = false;
  setTimeout(paPaintNew, 0);
  return { personal:false };
}
ACT['pa-new-toggle'] = () => { PA.newOff = !PA.newOff; paPaintNew(); };

// ---------- A Line's own box: the same chip, for the Line ----------
// Preferences are told once per Line, so its toggle turns them off or on for this Line (the Line's "Ignore my usual style").
function paLineBoxChipHTML(p, l, c) {
  if (!paShown() || paEmbed() || !p || !l) return '';
  paLoadLine(p, l);
  const d = paLineData(p, l);
  if (d && !paLineOn(d)) return '';
  const rules = paRules().filter(r => paApplies(r, p.id)), n = rules.length;
  if (!n) return '';
  const visual = Boolean(c?.flags?.make?.kind) || PA_VISUAL_WORDS.test(String(c?.text || ''));
  const taste = visual && PA.prof?.tasteCheck !== false && rules.some(r => r.facet === 'taste');
  return paToggleChipHTML(!d?.off, taste, n, 'pa-line-box-toggle', 'this Task');
}
async function paSetLineOff(h, off) {
  const data = await paCall(paLinePath(h.p, h.l), { method:'PUT', body:{ off } });
  PA.lines.set(paLineKey(h.p, h.l), { data, rev:h.p.rev || '', at:Date.now(), pending:false });
  paRepaintLine();
}
ACT['pa-line-box-toggle'] = async () => {
  const h = paLineHere(); if (!h) return;
  const d = paLineData(h.p, h.l);
  try { await paSetLineOff(h, !d?.off); } catch {}
};

// ---------- On a Line ----------
const paLineKey = (p, l) => `${p?.id || ''}:${l?.slug || l?.id || ''}`;
const paLinePath = (p, l, verb = '') => `${pathFor(p.id)}/lines/${encodeURIComponent(l.slug || l.id)}/personal${verb ? `/${verb}` : ''}`;
const paLineData = (p, l) => PA.lines.get(paLineKey(p, l))?.data || null;
function paLoadLine(p, l, { force = false } = {}) {
  if (!p || !l || paHosted() || paEmbed() || !paShown()) return;
  // A Line still being saved has no file yet: asking for it would only 404.
  if ((typeof isSaving === 'function' && isSaving(l.id)) || (!l.readRevision && !l.topicHash)) return;
  const k = paLineKey(p, l), prev = PA.lines.get(k), rev = p.rev || '';
  if (prev?.busy) return;
  if (!force && prev && (prev.pending || (Date.now() - prev.at < (prev.rev === rev ? 20000 : 3000)))) return;
  // Only the newest entry may take the answer: one that overlapped a save is out of date.
  const asked = { ...(prev || {}), pending:true, rev, at:Date.now() };
  PA.lines.set(k, asked);
  api(paLinePath(p, l)).then(data => {
    if (PA.lines.get(k) !== asked) return;
    PA.lines.set(k, { data:data && typeof data === 'object' ? data : null, rev, at:Date.now(), pending:false });
    const cur = project(), line = cur?.id === p.id && S.route?.view === 'line' && S.route.line === l.id ? lineById(cur, l.id) : null;
    if (line) paPaintLine(cur, line);
  }).catch(() => { asked.pending = false; });
}
const paLineOn = d => Boolean(d && d.available !== false);
function paLineCountHTML(p, l) {
  const d = paLineData(p, l), c = d?.counts || {};
  // The server counts unchanged answers as answered; on screen every answer it gave counts, and the changed ones are named after.
  const m = Number(c.changed) || 0, n = (Number(c.answered) || 0) + m;
  if (!paLineOn(d) || !n) return '';
  return `<button type="button" class="pa-line-count" data-act="pa-goto-answers">${paY('is-sm')}<span>${n} answered for you${m ? ` · ${m} changed by you` : ''}</span></button>`;
}
// The Line header's one Personal agent control, at the end of the meta row after a thin rule. A chip turns it on or off for this Line; once it has
// answered, the chip is a split pill and its second half jumps to those answers (they stay reachable when it is off). An archived or closed Line
// cannot be switched, so it keeps only the answers half. The longer "N answered for you · M changed by you" stays the heading of the answers.
function paLineChipHTML(p, l) {
  if (!paShown() || !p || !l) return '';
  const d = paLineData(p, l);
  if (!paLineOn(d)) return '';
  const c = d.counts || {}, m = Number(c.changed) || 0, n = (Number(c.answered) || 0) + m;
  const canSwitch = !l.archived && !l.closed;
  if (!canSwitch && !n) return '';
  const on = !d.off;
  const countBtn = lead => `<button type="button" class="pa-hd-btn is-count" data-act="pa-goto-answers" title="${esc(`${n} answered for you${m ? ` · ${m} changed by you` : ''}`)}">${lead}<span>${n} answered</span></button>`;
  if (!canSwitch) return `<span class="pa-hd"><span class="pa-hd-sep" aria-hidden="true"></span><span class="pa-hd-pill is-on is-solo">${countBtn(paY('is-sm'))}</span></span>`;
  const toggle = `<button type="button" class="pa-hd-btn is-toggle" data-act="pa-line-toggle" aria-pressed="${on}" title="${esc(`Answers routine questions the way you would. Click to turn it ${on ? 'off' : 'on'} for this Line.`)}">${paY(on ? 'is-sm' : 'is-sm is-off')}<span>${on ? 'Personal agent' : 'Personal agent off'}</span></button>`;
  return `<span class="pa-hd"><span class="pa-hd-sep" aria-hidden="true"></span><span class="pa-hd-pill ${on ? 'is-on' : 'is-off'}${n ? ' is-split' : ''}">${toggle}${n ? `<span class="pa-hd-div" aria-hidden="true"></span>${countBtn('')}` : ''}</span></span>`;
}
function paLineHTML(p, l) {
  if (!paShown()) return '';
  const d = paLineData(p, l);
  if (!paLineOn(d)) return '';
  const answers = Array.isArray(d.answers) ? d.answers : [];
  const inTasks = typeof lineTasksMode === 'function' && lineTasksMode();
  const hasRules = paRules().some(r => paApplies(r, p.id));
  if (inTasks && !answers.length) return '';
  if (!answers.length && !hasRules && !d.off) return '';
  const toggle = `<label class="pa-off"><button type="button" class="sch-switch" role="switch" aria-checked="${Boolean(d.off)}" data-act="pa-line-off" aria-label="Ignore my usual style"></button><span>Ignore my usual style</span></label>`;
  return `<div class="pa-line-head">${paLineCountHTML(p, l) || `<span class="pa-line-name">${paY('is-sm')}<span>Personal agent</span></span>`}${inTasks ? '' : toggle}</div>
    ${answers.map(a => paCardHTML(p, l, a)).join('')}`;
}
function paCardHTML(p, l, a) {
  const why = PA.openWhy.has(a.id), ch = PA.change?.id === a.id ? PA.change : null;
  const asked = [a.workLabel ? `Asked by ${a.workLabel}` : '', paWhen(a.at)].filter(Boolean).join(' · ');
  const rules = Array.isArray(a.rules) ? a.rules : [];
  const changeBox = ch ? `<div class="pa-change" role="group" aria-label="Change the answer">
      <div class="pa-change-opts" role="radiogroup" aria-label="${esc(a.question)}">${[...new Set([...(a.options || []), a.answer].filter(Boolean))].map(o => `<button type="button" role="radio" aria-checked="${ch.answer === o}" class="pa-change-opt${ch.answer === o ? ' on' : ''}" data-act="pa-change-pick" data-a="${esc(o)}"><span class="pa-radio" aria-hidden="true"></span><span>${esc(o)}</span></button>`).join('')}
        ${(a.options || []).length ? '' : `<input type="text" class="pa-change-own" id="paChangeOwn" value="${esc(ch.own || '')}" placeholder="Something else" aria-label="Something else">`}</div>
      <div class="pa-scopes seg" role="radiogroup" aria-label="Where this applies">${PA_SCOPES.map(([id, label]) => `<button type="button" role="radio" aria-checked="${ch.scope === id}" aria-selected="${ch.scope === id}" data-act="pa-change-scope" data-scope="${id}">${esc(label)}</button>`).join('')}</div>
      <div class="pa-change-acts"><button type="button" class="btn sm" data-act="pa-change-cancel">Cancel</button><button type="button" class="btn sm primary" data-act="pa-change-save" data-answer="${esc(a.id)}"${ch.busy ? ' disabled' : ''}>Change</button></div>
    </div>` : '';
  return `<article class="pa-card-q${a.changed ? ' is-changed' : ''}" data-answer="${esc(a.id)}" id="pa-${esc(a.id)}">
    <header class="pa-q"><p>${esc(a.question)}</p>${asked ? `<span>${esc(asked)}</span>` : ''}</header>
    <div class="pa-a">${paY()}
      <div class="pa-a-main">
        <span class="pa-a-label">${a.changed ? 'Changed by you' : 'Answered for you'}</span>
        <strong>${esc(a.answer)}</strong>
        ${a.changed && a.first && a.first !== a.answer ? `<span class="pa-a-was">It answered: ${esc(a.first)}</span>` : ''}
        ${a.why ? `<span class="pa-a-why">${esc(a.why)}</span>` : ''}
        <div class="pa-a-acts">
          ${rules.length ? `<button type="button" class="pa-link" data-act="pa-why" data-answer="${esc(a.id)}" aria-expanded="${why}">Why${ic(why ? 'up' : 'down', 12)}</button>` : ''}
          <button type="button" class="pa-link" data-act="pa-always-ask" data-q="${esc(a.question)}">Always ask me about this</button>
        </div>
        ${why ? `<ul class="pa-a-rules">${rules.map(r => `<li><button type="button" data-act="pa-rule-open" data-rule="${esc(r.id)}">${paY('is-sm')}<span>${esc(r.text)}</span></button></li>`).join('')}</ul>` : ''}
      </div>
      ${ch ? '' : `<button type="button" class="btn sm pa-change-btn" data-act="pa-change" data-answer="${esc(a.id)}">Change</button>`}
    </div>
    ${changeBox}
  </article>`;
}
// The header chip is drawn again only when its words or state change (compared with the English markup it was made from, so a translation or an
// optimistic click never makes it differ), and whoever had the keyboard on it keeps it: a redrawn button would drop focus to the page.
// paChipAct says which half of the chip in root has the keyboard; paChipRefocus gives it back to that half, or to the switch when that half is gone.
const paChipAct = root => { const a = typeof document !== 'undefined' ? document.activeElement : null; return a && root.contains(a) && a.closest?.('.pa-hd') ? a.dataset.act || '' : ''; };
function paChipRefocus(root, act) {
  const el = act && $('.pa-hd', root);
  if (el) ($(`[data-act="${act}"]`, el) || $('[data-act="pa-line-toggle"]', el) || $('button', el))?.focus({ preventScroll:true });
}
function paSyncChip(meta, html) {
  const cur = $('.pa-hd', meta);
  if (!html) { cur?.remove(); return; }
  if (cur && (cur.dataset.h === html || (!cur.dataset.h && cur.outerHTML === html))) { cur.dataset.h = html; return; }
  const act = cur ? paChipAct(cur) : '';
  let el;
  if (cur) { cur.insertAdjacentHTML('beforebegin', html); el = cur.previousElementSibling; cur.remove(); }
  else { meta.insertAdjacentHTML('beforeend', html); el = meta.lastElementChild; }
  el.dataset.h = html;
  paTr(el);
  paChipRefocus(el.parentElement, act);
}
function paPaintLine(p, l) {
  if (typeof document === 'undefined' || !p || !l) return;
  paLoadLine(p, l);
  const host = $('#lpPersonal');
  if (host && !(host.contains(document.activeElement) && document.activeElement?.id === 'paChangeOwn')) {
    const html = paLineHTML(p, l);
    host.hidden = !html;
    if (host.dataset.h !== html) { host.dataset.h = html; host.innerHTML = html; paTr(host); }
  }
  const meta = $('#lpHead .lp-meta');
  if (meta) paSyncChip(meta, paLineChipHTML(p, l));
  paMarkSuggestions(p, l);
  const box = typeof lineBoxPaint === 'function' && $('.lp-dock .composer[data-on="step"]');
  if (box) lineBoxPaint(box);
}
const paLineHere = () => { const p = project(), l = p && S.route?.view === 'line' ? lineById(p, S.route.line) : null; return p && l ? { p, l } : null; };
const paAnswer = (p, l, id) => (paLineData(p, l)?.answers || []).find(a => a.id === id) || null;
const paRepaintLine = () => { const h = paLineHere(); if (h) paPaintLine(h.p, h.l); };
ACT['pa-goto-answers'] = () => { const host = $('#lpPersonal'); if (host && !host.hidden) host.scrollIntoView({ block:'start', behavior:'smooth' }); };
ACT['pa-why'] = el => { const id = el.dataset.answer; if (PA.openWhy.has(id)) PA.openWhy.delete(id); else PA.openWhy.add(id); paRepaintLine(); };
ACT['pa-rule-open'] = el => openPersonal({ rule:el.dataset.rule });
ACT['pa-change'] = el => {
  const h = paLineHere(), a = h && paAnswer(h.p, h.l, el.dataset.answer); if (!a) return;
  PA.change = { id:a.id, answer:a.answer, own:'', scope:'once', busy:false };
  paRepaintLine();
};
ACT['pa-change-pick'] = el => { if (!PA.change) return; PA.change.answer = el.dataset.a; PA.change.own = ''; paRepaintLine(); };
ACT['pa-change-scope'] = el => { if (!PA.change) return; PA.change.own = $('#paChangeOwn')?.value ?? PA.change.own; PA.change.scope = el.dataset.scope || 'once'; paRepaintLine(); };
ACT['pa-change-cancel'] = () => { PA.change = null; paRepaintLine(); };
ACT['pa-change-save'] = async el => {
  const h = paLineHere(), ch = PA.change; if (!h || !ch || ch.busy) return;
  const a = paAnswer(h.p, h.l, el.dataset.answer); if (!a) return;
  const own = ($('#paChangeOwn')?.value ?? ch.own ?? '').trim(), answer = own || ch.answer;
  if (!answer || (answer === a.answer && ch.scope !== 'rule')) { PA.change = null; paRepaintLine(); return; }
  ch.busy = true; paRepaintLine();
  try {
    const res = await paCall(paLinePath(h.p, h.l, 'change'), { method:'POST', body:{ answerId:a.id, answer, scope:ch.scope } });
    PA.change = null;
    const k = paLineKey(h.p, h.l), entry = PA.lines.get(k);
    if (entry?.data && res?.answer) {
      const was = entry.data.answers.find(x => x.id === a.id);
      entry.data.answers = entry.data.answers.map(x => (x.id === a.id ? res.answer : x));
      if (was && !was.changed && res.answer.changed) entry.data.counts = { answered:Math.max(0, (Number(entry.data.counts?.answered) || 0) - 1), changed:(Number(entry.data.counts?.changed) || 0) + 1 };
    }
    if (res?.profile) paTake(res.profile);
    paRepaintLine();
    paLoadLine(h.p, h.l, { force:true });
    const later = Array.isArray(res?.laterWorks) ? res.laterWorks : [];
    toast(later.length ? `Changed. Told ${later.join(', ')}` : res?.mode === 'queued' ? 'Changed. A new Run takes it from here' : 'Changed');
    if (ch.scope === 'rule') {
      const rule = (res?.answer?.ruleIds || a.ruleIds || [])[0];
      if (rule) openPersonal({ rule, edit:true }); else openPersonal();
    }
  } catch { ch.busy = false; paRepaintLine(); }
};
ACT['pa-always-ask'] = el => {
  const text = el.dataset.q; if (!text) return;
  void paSave('/personal/always', { method:'POST', body:{ text } }).then(() => toast('It will always ask you about this')).catch(() => {});
};
ACT['pa-line-toggle'] = async () => {
  const h = paLineHere(); if (!h) return;
  const k = paLineKey(h.p, h.l), entry = PA.lines.get(k), was = entry?.data;
  if (!was || entry.busy) return;
  const off = !was.off;
  // The chip shows the new state at once, drawn from the data like every other state, so a failed save puts all of it back, not one attribute.
  PA.lines.set(k, { ...entry, data:{ ...was, off }, pending:false, busy:true });
  paRepaintLine();
  try {
    const data = await paCall(paLinePath(h.p, h.l), { method:'PUT', body:{ off } });
    PA.lines.set(k, { data, rev:h.p.rev || '', at:Date.now(), pending:false });
    toast(off ? 'Personal agent turned off for this Task' : 'Personal agent turned on for this Task');
  } catch {
    PA.lines.set(k, { ...(PA.lines.get(k) || entry), data:was, busy:false });
  }
  paRepaintLine();
};
ACT['pa-line-off'] = async el => {
  const h = paLineHere(); if (!h) return;
  const off = el.getAttribute('aria-checked') !== 'true';
  el.setAttribute('aria-checked', String(off));
  try {
    const data = await paCall(paLinePath(h.p, h.l), { method:'PUT', body:{ off } });
    PA.lines.set(paLineKey(h.p, h.l), { data, rev:h.p.rev || '', at:Date.now(), pending:false });
    toast(off ? 'This Task ignores your usual style' : 'This Task uses your usual style');
    paRepaintLine();
  } catch { el.setAttribute('aria-checked', String(!off)); }
};

// Open questions: the Personal agent's suggestion is picked already, with a small violet Suggested mark and its why.
const paSame = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
function paSuggestionFor(p, l, q) {
  const d = paLineData(p, l);
  if (!paLineOn(d) || !Array.isArray(d.suggestions) || !q) return null;
  const s = d.suggestions.find(x => paSame(x.question, q.text));
  if (!s) return null;
  const option = (q.options || []).find(o => paSame(o, s.answer));
  return option ? { ...s, option } : null;
}
// Called while the card is drawn: seeds the draft once, so the pick survives redraws and can still be taken off.
function paSeedSuggestion(p, l, q, rev, stepId) {
  const s = paSuggestionFor(p, l, q);
  if (!s || typeof qDraftKey !== 'function') return s;
  const k = qDraftKey(l.id, '__topic__', rev, p.id, stepId), drafts = (S.qDrafts ||= {})[k] ||= {};
  if (!drafts[`__pa:${q.id}`]) { drafts[`__pa:${q.id}`] = 1; if (!(q.id in drafts)) drafts[q.id] = s.option; }
  return s;
}
function paSuggestMarkHTML(s) {
  return s ? `<div class="pa-sug">${paY('is-sm')}<span><strong>Suggested</strong>${s.why ? ` · ${esc(s.why)}` : ''}</span></div>` : '';
}
function paMarkSuggestions(p, l) {
  const d = paLineData(p, l); if (!paLineOn(d) || !d.suggestions?.length) return;
  let seeded = false;
  for (const block of $$('.q-card .q-qblock[data-q-block]')) {
    if (block.querySelector('.pa-sug')) continue;
    const card = block.closest('.q-card'), first = block.querySelector('[data-act="pick-q-opt"]');
    if (!first || first.dataset.line !== l.id) continue;
    const qid = block.dataset.qBlock, text = block.querySelector('p')?.textContent || '';
    const options = $$('[data-act="pick-q-opt"]', block).map(b => b.dataset.a);
    const s = paSeedSuggestion(p, l, { id:qid, text, options }, card?.dataset.questionRev || '', card?.dataset.step || '');
    if (!s) continue;
    block.querySelector('p')?.insertAdjacentHTML('afterend', paSuggestMarkHTML(s));
    seeded = true;
  }
  if (seeded && typeof syncQDraftUI === 'function') syncQDraftUI(l.id);
}

// Your taste check: each finding can be waved off; the Line leaves it as it was and the cited rule counts for less.
const paTasteRelay = r => Array.isArray(r?.names) && r.names.some(n => /your taste/i.test(String(n)));
function paFindingActHTML(l, r, finding) {
  if (!paTasteRelay(r) || paHosted() || !r.brief) return '';
  const k = `${l.id}:${r.brief.id}:${finding}`;
  if (PA.nap.has(k)) return '<span class="pa-nap-done">Left as it was</span>';
  return `<button type="button" class="btn sm pa-nap" data-act="pa-not-problem" data-line="${esc(l.id)}" data-work="${esc(r.brief.id)}" data-target="${esc(r.target?.id || '')}" data-finding="${esc(paFindingRaw(r, finding))}" data-short="${esc(finding)}">Not a problem</button>`;
}
// The list shows a finding shortened; the server needs its whole line, with the (rule: id) the check named.
function paFindingRaw(r, finding) {
  const md = typeof relayDoc === 'function' && typeof project === 'function' ? relayDoc(project(), r.brief) || '' : '';
  const norm = x => String(x || '').replace(/[*_`]+/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const key = norm(finding).replace(/[….]+$/, '').slice(0, 40);
  const raw = key && md.split('\n').find(line => norm(line).includes(key));
  return raw ? raw.replace(/^\s*(?:\d+[.)]|[-*•])\s+/, '').trim() : finding;
}
ACT['pa-not-problem'] = async el => {
  const p = project(), l = p && lineById(p, el.dataset.line); if (!l) return;
  const finding = el.dataset.finding || '', work = el.dataset.work || '';
  el.disabled = true;
  try {
    await paCall(paLinePath(p, l, 'not-a-problem'), { method:'POST', body:{ work, finding, ...(el.dataset.target ? { target:el.dataset.target } : {}) } });
    PA.nap.add(`${l.id}:${work}:${el.dataset.short || finding}`);
    el.outerHTML = '<span class="pa-nap-done">Left as it was</span>';
    toast('Told the Task to leave it as it was');
    void loadPersonal({ force:true });
  } catch { el.disabled = false; }
};
