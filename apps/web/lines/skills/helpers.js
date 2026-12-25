// Challengers, skills and workflows on one page.
// ---------- Helpers together (Challengers, Skills & Workflows) ----------
const KIT = {
  challengers:{ one:'Challenger', many:'Challengers', icon:'challenger', add:'New challenger', manage:'Manage challengers', say:'Independent AI checks before you see it',
    addHint:'Write what a second pair of eyes should check, or ask AI to draft one.',
    how:[['pen', 'You ask'], ['spark', 'The agent builds'], ['challenger', 'Independent AI checks', true], ['check', 'Verified']] },
  skills:{ one:'Skill', many:'Skills', icon:'skill', add:'New skill', manage:'Manage skills', say:'Craft rules the agent follows',
    addHint:'Write a craft rule once; add it to any task or keep it always on.',
    how:[['pen', 'Write once'], ['skill', 'The agent follows it', true], ['check', 'Verified output']] },
  workflows:{ one:'Workflow', many:'Workflows', icon:'workflow', add:'New workflow', manage:'Manage workflows', say:'Step-by-step plans the agent runs',
    addHint:'Chain work, review, and fixes into reusable Markdown steps.',
    how:[['pen', 'You ask'], ['workflow', 'Agent picks or runs steps', true], ['check', 'Reviewed result']] },
};
function kitHowHTML(kind) {
  const k = KIT[kind]; if (!k) return '';
  return `<ol class="kit-how" aria-label="${esc(`How a ${k.one} works`)}">${k.how.map(([icon, words, key]) => `<li${key ? ' class="is-key"' : ''}><span class="kit-how-ic" aria-hidden="true">${ic(icon, 13)}</span><span>${esc(words)}</span></li>`).join('')}</ol>`;
}
const kitHere = kind => (kind === 'skills' ? skillsHere() : kind === 'workflows' ? workflowsHere() : kind === 'challengers' && typeof challengersHere === 'function' && challengersHere());
const kitList = kind => (kind === 'skills' ? SKL.list : kind === 'workflows' ? wfEnabledList() : typeof CHL !== 'undefined' ? CHL.list : null) || [];
const kitChosen = (kind, c) => (kind === 'skills' ? boxSkills(c) : kind === 'workflows' ? (c?.flags?.workflow ? [{ id:c.flags.workflow }] : []) : typeof boxChallengers === 'function' ? boxChallengers(c) : []);
const kitTabs = form => (form && form.dataset.sharedNote !== '1' && form.dataset.on !== 'markup' ? ['workflows', 'challengers', 'skills'].filter(kitHere) : []);
const kitTab = id => Object.prototype.hasOwnProperty.call(KIT, id);
function kitLoad({ force = false, maxAge = 5000 } = {}) {
  const now = Date.now(), waits = [];
  const chlStale = typeof CHL !== 'undefined' && typeof loadChallengers === 'function' && challengersHere() && (force || !CHL.loaded || CHL.error || now - CHL.at >= maxAge);
  const sklStale = skillsHere() && (force || !SKL.loaded || SKL.error || now - SKL.at >= maxAge);
  const wfStale = workflowsHere() && (force || !WF.loaded || now - WF.at >= maxAge);
  const prevChl = typeof CHL !== 'undefined' ? CHL.sig : '', prevSkl = SKL.sig, prevWf = WF.sig;
  if (chlStale) waits.push(loadChallengers({ force, maxAge }));
  if (sklStale) waits.push(loadSkills({ force, maxAge }));
  if (wfStale) waits.push(loadWorkflows({ force, maxAge }));
  if (!waits.length) return;
  void Promise.all(waits).then(() => {
    const changed = (typeof CHL !== 'undefined' && CHL.sig !== prevChl) || SKL.sig !== prevSkl || WF.sig !== prevWf || !prevChl || !prevSkl || !prevWf;
    if (changed && $('#qsAdd') && typeof qsRefreshAddPanel === 'function') qsRefreshAddPanel(undefined, { allowClosed:true });
  });
}
function kitTabsHTML(form, c, tab) {
  const tabs = kitTabs(form);
  if (!tabs.length) return '';
  kitLoad();
  const tr = typeof linesT === 'function' ? linesT : v => v;
  return `<div class="qs-tabs-wrap qs-kit-tabs" role="tablist" aria-label="${esc(tr('Workflows, Challengers and Skills'))}">${tabs.map(id => {
    const k = KIT[id], count = kitList(id).length, picked = kitChosen(id, c).length > 0;
    return `<button type="button" class="qs-tab qs-kit-tab" role="tab" aria-selected="${tab === id}" data-act="qs-add-tab" data-tab="${id}" title="${esc(k.say)}">${ic(k.icon, 14)}<span class="qs-kit-label">${esc(k.many)}</span><span class="qs-tab-cnt">${count}</span>${picked ? '<span class="qs-tab-dot" aria-hidden="true"></span>' : ''}</button>`;
  }).join('')}</div>`;
}
// PenEcho's own helpers say what they do in one line; the beginning of the brief stands for the others.
const kitWordsHTML = (line, brief) => `<p class="kit-card-words${line ? ' is-line' : ''}">${esc(line || String(brief || '').trim().slice(0, 400))}</p>`;
function kitBodyHTML(form, c, kind) {
  const k = KIT[kind], list = kitList(kind), chosen = kitChosen(kind, c), embed = typeof EMBED !== 'undefined' && EMBED;
  if (kind === 'workflows') {
    const tr = typeof linesT === 'function' ? linesT : v => v;
    const pickedId = workflowsPickable(form, c) ? String(c?.flags?.workflow || '') : '';
    const cards = list.map(w => {
      const on = pickedId === w.id;
      const use = `<button type="button" class="qs-card-use" data-act="kit-use" data-kit="workflows" data-id="${esc(w.id)}" aria-pressed="${on}" aria-label="${esc(`${on ? 'Selected' : 'Use'} ${w.name}`)}">${on ? ic('check', 12) : 'Use'}</button>`;
      const chainText = (w.chain || []).map(st => st.name || st.id).join(' → ');
      const manualHint = w.auto === false ? (w.id === 'goal-loop' ? '/goal' : tr('Manual')) : '';
      const metaHtml = manualHint
        ? `<span class="kit-card-stage-group"><span class="kit-card-stage">${esc(wfSourceLabel(w))}</span><span class="kit-card-manual"${w.id === 'goal-loop' ? ' data-no-i18n' : ''}>${esc(manualHint)}</span></span>`
        : `<span class="kit-card-stage">${esc(wfSourceLabel(w))}</span>`;
      const foot = `<div class="kit-card-row">${metaHtml}${embed ? '' : `<button type="button" class="link kit-card-edit" data-act="kit-edit" data-kit="workflows" data-id="${esc(w.id)}">Edit</button>`}</div>`;
      return `<article class="qs-card kit-card${on ? ' is-on' : ''}"><div class="qs-card-foot">
        <div class="qs-card-top"><div class="qs-card-meta"><span class="qs-card-name" title="${esc(w.name)}">${esc(w.name)}</span></div>${use}</div>
        ${kitWordsHTML(helperLine(kind, w), w.description || chainText)}
        ${foot}
      </div></article>`;
    }).join('');
    const add = embed ? '' : `<article class="qs-card kit-card kit-card-new"><div class="qs-card-foot">
        <div class="qs-card-top"><div class="qs-card-meta"><span class="qs-card-name">Manage workflows</span></div></div>
        <p class="kit-new-hint">${esc(k.addHint)}</p>
        <div class="kit-new-acts"><button type="button" class="btn sm" data-act="open-workflows">${ic('workflow', 13)}<span>Open Workflows</span></button><button type="button" class="btn sm" data-act="kit-ask" data-kit="workflows">${ic('spark', 13)}<span>Ask AI</span></button></div>
      </div></article>`;
    return `<div class="kit-how-wrap">${kitHowHTML(kind)}</div>
      <div class="qs-grid-scroll"><div class="qs-grid kit-grid">${cards}${add}</div></div>`;
  }
  const most = kind === 'skills' ? SKL_MOST : CHL_MOST;
  const full = chosen.length >= most;
  const cards = list.map(x => {
    const always = kind === 'skills' && x.always, on = always || chosen.some(y => y.id === x.id);
    const use = always
      ? `<span class="kit-card-on" title="PenEcho gives it to the agent in every conversation">${ic('check', 11)}<span>On</span></span>`
      : `<button type="button" class="qs-card-use" data-act="kit-use" data-kit="${kind}" data-id="${esc(x.id)}" aria-pressed="${on}" aria-label="${esc(`${on ? 'Selected' : 'Use'} ${x.name}`)}"${!on && full ? ' disabled' : ''}>${on ? ic('check', 12) : 'Use'}</button>`;
    const foot = `<div class="kit-card-row">${kind === 'skills' ? `<label class="kit-always"><button type="button" class="sch-switch" role="switch" aria-checked="${Boolean(x.always)}" aria-label="${esc(`Always on: ${x.name}`)}" data-act="kit-always" data-id="${esc(x.id)}" title="PenEcho gives it to the agent in every conversation"></button><span>Always on</span></label>` : (x.stage ? `<span class="kit-card-stage">${esc(x.stage)}</span>` : '<span></span>')}${embed ? '' : `<button type="button" class="link kit-card-edit" data-act="kit-edit" data-kit="${kind}" data-id="${esc(x.id)}">Edit</button>`}</div>`;
    return `<article class="qs-card kit-card${on ? ' is-on' : ''}"><div class="qs-card-foot">
      <div class="qs-card-top"><div class="qs-card-meta"><span class="qs-card-name" title="${esc(x.name)}">${esc(x.name)}</span></div>${use}</div>
      ${kitWordsHTML(helperLine(kind, x), kind === 'skills' ? x.text : x.brief)}
      ${foot}
    </div></article>`;
  }).join('');
  const add = embed ? '' : `<article class="qs-card kit-card kit-card-new"><div class="qs-card-foot">
      <div class="qs-card-top"><div class="qs-card-meta"><span class="qs-card-name">${esc(k.add)}</span></div></div>
      <p class="kit-new-hint">${esc(k.addHint)}</p>
      <div class="kit-new-acts"><button type="button" class="btn sm" data-act="kit-edit" data-kit="${kind}" data-id="new">${ic('pen', 13)}<span>Write it</span></button><button type="button" class="btn sm" data-act="kit-ask" data-kit="${kind}">${ic('spark', 13)}<span>Ask AI</span></button></div>
    </div></article>`;
  return `<div class="kit-how-wrap">${kitHowHTML(kind)}</div>
    <div class="qs-grid-scroll"><div class="qs-grid kit-grid">${cards}${add}</div></div>`;
}
function kitOpenTab(form, kind) {
  if (typeof qsSetAddOpen !== 'function' || !form?.closest?.('#qsRoot') || !$('#qsAdd') || !kitTabs(form).includes(kind)) return false;
  qsSetAddOpen(true, { tab:kind });
  return true;
}
ACT['kit-use'] = el => {
  const form = skillFormOf(el) || $('#qsRoot .composer'); if (!form) return;
  const kind = el.dataset.kit;
  if (kind === 'workflows') {
    const id = el.dataset.id, cur = String(comp(form.dataset.comp)?.flags?.workflow || '');
    setBoxWorkflow(form.dataset.comp, cur === id ? '' : id);
    return;
  }
  const x = kitList(kind).find(y => y.id === el.dataset.id); if (!x) return;
  if (kind === 'skills') toggleBoxSkill(form.dataset.comp, x); else toggleBoxChallenger(form.dataset.comp, x);
};
ACT['kit-always'] = async el => {
  const s = skillById(el.dataset.id); if (!s || SKL.busy) return;
  const next = !s.always, form = skillFormOf(el) || $('#qsRoot .composer');
  el.setAttribute('aria-checked', String(next));
  const saved = await setSkillAlways(s.id, next);
  if (saved && next && form) { const key = form.dataset.comp, chosen = boxSkills(comp(key)); if (chosen.some(y => y.id === s.id)) { setBoxSkills(key, chosen.filter(y => y.id !== s.id)); return; } }
  if (form && typeof qsRefreshAddPanel === 'function' && $('#qsAdd')) qsRefreshAddPanel(form, { force:true });
};
ACT['kit-edit'] = el => (el.dataset.kit === 'skills' ? openSkills(el.dataset.id) : el.dataset.kit === 'workflows' ? openWorkflows(el.dataset.id) : openChallengers(el.dataset.id));
function kitAskWords(kind, item) {
  const k = KIT[kind];
  return item ? `Change the PenEcho ${k.one} “${item.name}”: ` : `Add a PenEcho ${k.one}: `;
}
function workflowAskWords(id) {
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const item = id ? workflowById(id) || (WF.detail?.id === id ? WF.detail : null) : null;
  const name = item?.name || id;
  const heading = id
    ? tr('Change the PenEcho workflow "{name}" (id: {id}):').replace(/\{(name|id)\}/g, (_, key) => key === 'name' ? name : id)
    : tr('Create a new PenEcho workflow:');
  const details = id
    ? ['[What should change?]', '[What should stay the same?]']
    : ['[What should the workflow do?]', '[When should it be used, and when should it be avoided?]', '[What steps, reviews, and outputs should it have?]'];
  return [heading, ...details.map(tr), '', tr('Grill me with clarifying questions about the workflow before creating or updating it.')].join('\n');
}
function kitAsk(kind, id) {
  if (!KIT[kind] || typeof comp !== 'function') return;
  const workflow = kind === 'workflows';
  const item = !workflow && id ? kitList(kind).find(x => x.id === id) : null;
  const words = workflow ? workflowAskWords(id) : kitAskWords(kind, item);
  const box = comp(typeof QS_KEY === 'string' ? QS_KEY : 'quick-start');
  const had = String(box.text || '').trim();
  box.text = had && !had.startsWith(words.trim()) ? `${words}\n\n${had}` : had ? box.text : words;
  const openBracket = workflow ? words.indexOf('\n[') : -1;
  const start = openBracket >= 0 ? openBracket + 1 : words.length;
  const closeBracket = openBracket >= 0 ? words.indexOf(']', start) : -1;
  const end = closeBracket >= 0 ? closeBracket + 1 : start;
  box.caret = { start, end, dir:'none', top:0 };
  let wfWarn = null;
  if (workflow) {
    const pickable = workflowsPickable(null, box);
    const createWf = workflowById(CREATE_WORKFLOW_ID);
    const createOff = pickable && Boolean(WF.loaded && createWf && createWf.enabled === false);
    if (pickable && !createOff) {
      box.flags.workflow = CREATE_WORKFLOW_ID;
      box.flags.workflows = true;
      if (typeof QS !== 'undefined') QS.wfOverride = true;
    } else {
      delete box.flags.workflow;
      delete box.flags.workflows;
      if (typeof QS !== 'undefined') QS.wfOverride = null;
      wfWarn = createOff
        ? { msg:'Create workflow is turned off. Turn it on in Workflows to run it automatically.', action:{ label:'Open Workflows', tag:'wf-off', fn:() => openWorkflows(CREATE_WORKFLOW_ID, { tab:'yours' }) } }
        : { msg:'Workflows are turned off. Turn them on in Settings to run Create workflow.', action:typeof openSettings === 'function' ? { label:'Open Settings', tag:'wf-off', fn:() => openSettings('workflows') } : undefined };
    }
    delete box.flags.prefer;
    if (typeof closeMenu === 'function') closeMenu();
  }
  if (typeof rememberBoxes === 'function') rememberBoxes();
  const input = $('#qsRoot .qs-input');
  if (S.quickStart && input) {
    input.value = box.text;
    if (typeof qsSetAddOpen === 'function') qsSetAddOpen(false);
    syncComposer(input.closest('.composer'));
    if (typeof refreshQuickStart === 'function') refreshQuickStart();
    input.focus({ preventScroll:true });
    input.setSelectionRange(start, end);
  } else if (typeof openQuickStart === 'function') {
    void openQuickStart();
  }
  if (wfWarn && typeof toast === 'function') toast(wfWarn.msg, wfWarn.action);
}
ACT['kit-ask'] = el => kitAsk(el.dataset.kit, el.dataset.id || '');

// Top-bar tabs shared by Routines, Challengers, Skills, UI Designs, Slides, and Workflows.
const uiToolsHere = () => (typeof uiDesignsHere === 'function' ? uiDesignsHere() : true);
const slideToolsHere = () => (typeof slidesHere === 'function' ? slidesHere() : !(typeof HOSTED !== 'undefined' && HOSTED));
function kitProjbarNavHTML() {
  const chl = typeof challengersHere === 'function' && challengersHere(), skl = skillsHere(), wf = workflowsHere();
  const ui = uiToolsHere(), sld = slideToolsHere();
  if (!chl && !skl && !wf && !ui && !sld) return '';
  const v = S.route?.view === 'playbooks' ? 'workflows' : S.route?.view;
  const items = [
    ['schedules', 'Routines', 'schedule', 'open-schedules'],
    ...(chl ? [['challengers', 'Challengers', 'challenger', 'open-challengers']] : []),
    ...(skl ? [['skills', 'Skills', 'skill', 'open-skills']] : []),
    ...(ui ? [['ui-designs', 'UI Designs', 'ui', 'open-ui-designs']] : []),
    ...(sld ? [['slides', 'Slides', 'slides', 'open-slides']] : []),
    ...(wf ? [['workflows', 'Workflows', 'workflow', 'open-workflows']] : []),
    ...(typeof paShown === 'function' && paShown() ? [['personal', 'Personal agent', 'personal', 'open-personal']] : []),
  ];
  return `<nav class="subnav kit-subnav" aria-label="Routines, Challengers, Skills, UI Designs, Slides and Workflows">${items.map(([id, label, icon, act]) => {
    const on = v === id;
    return `<button type="button" data-act="${act}" class="${on ? 'on' : ''}"${on ? ' aria-current="page"' : ''}>${ic(icon, 16)}<span>${esc(label)}</span></button>`;
  }).join('')}</nav>`;
}

// The rail's last rows: Workflows on its own, then Helpers folding Routines, Challengers, Skills, UI Designs, Slides, and the Personal agent under it.
// Schedules' running or needs-you mark (drawn by schedules.js) sits on its own row while Helpers is open, and on the Helpers row when folded.
const kitPageOn = view => (S.route?.view === view || (view === 'workflows' && S.route?.view === 'playbooks')) && !S.quickStart && !S.newPage && !S.shelfPage && !(typeof window !== 'undefined' && window.PenEchoCanvasShell?.active);
let railToolsOpen = false, railToolsAt = '';
function railKitHTML({ schedulesOn = false, mark = '' } = {}) {
  const chl = typeof challengersHere === 'function' && challengersHere(), skl = skillsHere(), wf = workflowsHere();
  const ui = uiToolsHere(), sld = slideToolsHere();
  const pa = typeof paShown === 'function' && paShown();
  const schOn = Boolean(schedulesOn && !(typeof window !== 'undefined' && window.PenEchoCanvasShell?.active));
  const wfOn = Boolean(wf && kitPageOn('workflows'));
  const workflows = wf ? `<div class="rail-item rail-workflows"><button type="button" class="rail-row${wfOn ? ' on' : ''}" data-act="open-workflows"${wfOn ? ' aria-current="page"' : ''} aria-label="Workflows" title="Workflows"><span class="pglyph rail-mark" style="--s:22px">${ic('workflow', 17)}</span><span class="rail-name">Workflows</span></button></div>` : '';
  // Nothing else to fold: Schedules stays a row of its own.
  if (!chl && !skl && !pa && !ui && !sld) {
    return `${workflows}<div class="rail-item rail-schedules"><button type="button" class="rail-row${schOn ? ' on' : ''}" data-act="open-schedules"${schOn ? ' aria-current="page"' : ''} aria-label="Routines" title="Routines"><span class="pglyph rail-mark" style="--s:22px">${ic('schedule', 17)}</span><span class="rail-name">Routines</span>${mark}</button></div>`;
  }
  const here = schOn ? 'schedules' : chl && kitPageOn('challengers') ? 'challengers' : skl && kitPageOn('skills') ? 'skills' : ui && kitPageOn('ui-designs') ? 'ui-designs' : sld && kitPageOn('slides') ? 'slides' : pa && kitPageOn('personal') ? 'personal' : '';
  if (here && here !== railToolsAt) railToolsOpen = true;
  railToolsAt = here;
  const row = (act, icon, name, on) => `<button type="button" class="rail-row${on ? ' on' : ''}" data-act="${act}"${on ? ' aria-current="page"' : ''} title="${esc(name)}"><span class="pglyph rail-mark" style="--s:19px">${ic(icon, 15)}</span><span class="rail-name">${esc(name)}</span></button>`;
  const schedulesRow = row('open-schedules', 'schedule', 'Routines', here === 'schedules').replace('</button>', `${mark}</button>`);
  const list = railToolsOpen ? `<div class="rail-tools-list" role="group" aria-label="Helpers">${schedulesRow}${chl ? row('open-challengers', 'challenger', 'Challengers', here === 'challengers') : ''}${skl ? row('open-skills', 'skill', 'Skills', here === 'skills') : ''}${ui ? row('open-ui-designs', 'ui', 'UI Designs', here === 'ui-designs') : ''}${sld ? row('open-slides', 'slides', 'Slides', here === 'slides') : ''}${typeof paRailRowHTML === 'function' ? paRailRowHTML(row, here) : ''}</div>` : '';
  const names = ['Routines', chl && 'Challengers', skl && 'Skills', ui && 'UI Designs', sld && 'Slides', pa && 'Personal agent'].filter(Boolean).join(', ');
  const paDot = pa && (PA.prof?.pending || []).length ? '<i class="pa-dot" aria-label="Learned something"></i>' : '';
  const marks = !railToolsOpen && (mark || paDot) ? `<span class="rail-tools-marks">${mark}${paDot}</span>` : '';
  return `${workflows}<div class="rail-item rail-tools"><button type="button" class="rail-row rail-tools-btn${here ? ' is-here' : ''}" data-act="rail-tools" aria-expanded="${railToolsOpen}" title="${esc(names)}"><span class="pglyph rail-mark" style="--s:22px">${ic('moreTools', 17)}</span><span class="rail-name">Helpers</span>${marks}<span class="rail-tools-chev" aria-hidden="true">${ic('down', 13)}</span></button>${list}</div>`;
}
const railIconsOnly = () => typeof matchMedia === 'function' && matchMedia('(min-width: 601px) and (max-width: 1100px)').matches;
ACT['rail-tools'] = el => {
  if (railIconsOnly()) {
    openMenu(el, [
      { label:'Routines', icon:'schedule', on:kitPageOn('schedules'), fn:() => { if (typeof openSchedules === 'function') openSchedules(S.route?.view === 'schedules' ? S.route.schedule : undefined); } },
      ...(typeof challengersHere === 'function' && challengersHere() ? [{ label:'Challengers', icon:'challenger', on:kitPageOn('challengers'), fn:() => openChallengers() }] : []),
      ...(skillsHere() ? [{ label:'Skills', icon:'skill', on:kitPageOn('skills'), fn:() => openSkills() }] : []),
      ...(uiToolsHere() ? [{ label:'UI Designs', icon:'ui', on:kitPageOn('ui-designs'), fn:() => { if (typeof openUiDesigns === 'function') openUiDesigns(); else go({ view:'ui-designs' }); } }] : []),
      ...(slideToolsHere() ? [{ label:'Slides', icon:'slides', on:kitPageOn('slides'), fn:() => { if (typeof openSlides === 'function') openSlides(); else go({ view:'slides' }); } }] : []),
      ...(typeof paShown === 'function' && paShown() ? [{ label:'Personal agent', icon:'personal', on:kitPageOn('personal'), fn:() => openPersonal() }] : []),
    ]);
    return;
  }
  railToolsOpen = !railToolsOpen;
  renderRail();
};
