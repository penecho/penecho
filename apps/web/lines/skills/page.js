// The Skills page.
// ---------- The Skills page: stage + subgroup list on the left, editor on the right ----------
const skillsPageUp = () => S.route?.view === 'skills' && !S.quickStart && !S.newPage && !S.shelfPage && !(typeof window !== 'undefined' && window.PenEchoCanvasShell?.active);
const sklParseKeywords = input => (typeof parseKitKeywords === 'function' ? parseKitKeywords(input) : String(input ?? '').split(/[,，、;；\r\n]+/).map(x => x.trim()).filter(Boolean));
const sklFormatKeywords = list => (typeof formatKitKeywords === 'function' ? formatKitKeywords(list) : sklParseKeywords(list).join(', '));
const sklSameKeywords = (a, b) => (typeof sameKitKeywords === 'function' ? sameKitKeywords(a, b) : sklFormatKeywords(a).toLowerCase() === sklFormatKeywords(b).toLowerCase());
const sklSameList = (a, b) => (typeof sameKitList === 'function' ? sameKitList(a, b) : JSON.stringify(a || ['any']) === JSON.stringify(b || ['any']));
const skillSnapshot = sel => (sel
  ? {
      name:sel.name || '', text:sel.text || '', keywords:sklFormatKeywords(sel.keywords),
      always:Boolean(sel.always), stage:sel.stage || 'make', kinds:[...(sel.kinds || ['any'])],
      auto:sel.auto !== false, applies:sel.applies || '',
    }
  : { name:'', text:'', keywords:'', always:false, stage:'make', kinds:['any'], auto:true, applies:'' });
function skillDraft(sel) {
  const id = sel ? sel.id : 'new', snap = skillSnapshot(sel);
  if (SKL.draft?.id !== id) { SKL.draft = { id, ...snap, base:snap }; return SKL.draft; }
  if (sel && SKL.draft.base && !skillDirty(SKL.draft.base, SKL.draft) && skillDirty(snap, SKL.draft.base)) {
    SKL.draft = { id, ...snap, base:snap };
  }
  return SKL.draft;
}
function refreshSkillsPage() {
  if (!skillsPageUp() || SKL.promise || SKL.busy || Date.now() - SKL.at < 6000) return;
  const before = SKL.sig;
  void loadSkills({ force:true }).then(() => { if (SKL.sig !== before) skillsRepaint(); });
}
const skillDirty = (sel, d) => (sel
  ? d.name.trim() !== sel.name || d.text.trim() !== sel.text
    || !sklSameKeywords(d.keywords, sel.keywords) || Boolean(d.always) !== Boolean(sel.always)
    || (d.stage || 'make') !== (sel.stage || 'make')
    || !sklSameList(d.kinds, sel.kinds)
    || Boolean(d.auto) !== (sel.auto !== false)
    || String(d.applies || '').trim() !== String(sel.applies || '').trim()
  : Boolean(d.name.trim() || d.text.trim() || sklParseKeywords(d.keywords).length || String(d.applies || '').trim()));

function skillGroupedRowsHTML(items, selectedId) {
  if (!items.length) return '<p class="chl-empty-filter">No Skills match this filter.</p>';
  const stages = typeof HELPER_STAGES !== 'undefined' ? HELPER_STAGES : [['idea', 'Idea'], ['plan', 'Plan'], ['make', 'Make'], ['check', 'Check'], ['finish', 'Finish'], ['changes', 'Changes']];
  let html = '';
  for (const [stageId, stageLabel] of stages) {
    const group = items.filter(s => (s.stage || 'make') === stageId);
    if (!group.length) continue;
    html += `<div class="chl-stage-group"><div class="chl-stage-head"><span>${esc(stageLabel)}</span><em>${group.length}</em></div>`;
    if (stageId === 'make' && group.some(s => s.sub)) {
      const subs = [...new Set(group.map(s => s.sub || 'General'))];
      for (const sub of subs) {
        const subItems = group.filter(s => (s.sub || 'General') === sub);
        html += `<div class="chl-sub-head">${esc(sub)}</div>${subItems.map(s => skillRowHTML(s, selectedId)).join('')}`;
      }
    } else {
      html += group.map(s => skillRowHTML(s, selectedId)).join('');
    }
    html += '</div>';
  }
  return html;
}
function skillsPageHTML(p, r) {
  const empty = (title, words, button = '') => `<div class="sch-page"><div class="sch-empty"><span class="sch-empty-ic">${ic('skill', 20)}</span><h1>${title}</h1><p>${esc(words)}</p>${button}</div></div>`;
  if (!skillsHere()) return empty('Skills', SKL.error || 'Skills work in PenEcho on a computer.');
  if (!SKL.loaded && !SKL.promise && !SKL.error) void loadSkills().then(skillsRepaint);
  if (!SKL.loaded && SKL.error) return empty('Skills', SKL.error, '<button type="button" class="btn primary" data-act="skl-reload">Try again</button>');
  if (!SKL.loaded) return `<div class="sch-page"><div class="sch-loading" role="status"><span class="spin"></span><span>Loading skills…</span></div></div>`;
  const all = SKL.list || [];
  const serverIds = SKL.searchQ === SKL.query.trim() ? SKL.searchIds : null;
  const filtered = all.filter(s => (typeof helperMatchesFilter === 'function' ? helperMatchesFilter(s, SKL.query, SKL.kind, serverIds) : true));
  const making = r.skill === 'new' || !all.length;
  const sel = making ? null : all.find(s => s.id === r.skill) || filtered[0] || all[0];
  const want = sel ? sel.id : 'new';
  if (r.skill !== want) { S.route = { ...S.route, skill:want }; if (typeof syncHash === 'function') syncHash(true); }
  const back = SKL.missing || all.some(s => s.changed);
  const kinds = typeof HELPER_KINDS !== 'undefined' ? HELPER_KINDS : [['all', 'All']];
  const filters = `<div class="chl-filter-bar">
    <div class="chl-search-wrap">${ic('search', 14)}<input type="search" class="chl-search" id="sklSearch" value="${esc(SKL.query)}" placeholder="Search skills…" aria-label="Search skills" autocomplete="off"></div>
    <div class="chl-kind-pills" role="group" aria-label="Filter by kind of work">${kinds.map(([k, label]) => `<button type="button" class="chl-kind-pill${SKL.kind === k ? ' on' : ''}" data-act="skl-filter" data-kind="${k}" aria-pressed="${SKL.kind === k}">${esc(label)}</button>`).join('')}</div>
  </div>`;
  return `<div class="sch-wrap chl-wrap skl-wrap">
    <div class="sch-list-pane">
      ${filters}
      <div class="sch-list" role="list" aria-label="Skills">${making ? `<div class="sch-row-wrap" role="listitem"><button type="button" class="sch-row on" aria-current="true"><span class="sch-row-main"><span class="sch-row-title is-auto">New skill</span></span></button></div>` : ''}${skillGroupedRowsHTML(filtered, sel?.id)}</div>
      ${back ? `<button type="button" class="link chl-restore" data-act="skl-restore">Restore PenEcho’s own</button>` : ''}
    </div>
    <div class="sch-detail" id="sklDetail">${skillDetailHTML(sel, skillDraft(sel))}</div>
  </div>`;
}
function skillRowHTML(s, selected) {
  const line = helperLine('skills', s), used = s.uses ? `Used ${s.uses} ${s.uses === 1 ? 'time' : 'times'}` : line || (s.applies ? s.applies.slice(0, 46) : '');
  const badge = s.always
    ? '<span class="skl-row-on">Always on</span>'
    : s.autopilotAlways
      ? '<span class="skl-row-core" title="Always active on Autopilot runs">Core</span>'
      : (s.auto !== false ? '<span class="chl-row-auto">Auto</span>' : '');
  return `<div class="sch-row-wrap" role="listitem"><button type="button" class="sch-row${s.id === selected ? ' on' : ''}" data-act="skl-select" data-skl="${esc(s.id)}" aria-current="${s.id === selected ? 'true' : 'false'}" title="${esc(s.name)}"><span class="sch-row-main"><span class="sch-row-title">${esc(line ? linesT(s.name) : s.name)}</span>${used ? `<span class="sch-row-sub${used === line ? ' is-line' : ''}">${esc(used)}</span>` : ''}</span>${badge}</button></div>`;
}
function skillDetailHTML(sel, d) {
  const pills = [];
  if (sel?.practice) pills.push(`<span class="sch-meta-pill is-proof">${ic('check', 13)}<span>${esc(sel.practice)}</span></span>`);
  if (sel?.autopilotAlways) pills.push('<span class="sch-meta-pill is-core">Core Autopilot rule</span>');
  if (sel?.uses) pills.push(`<span class="sch-meta-pill">${ic('skill', 13)}<strong>Used ${sel.uses} ${sel.uses === 1 ? 'time' : 'times'}</strong>${sel.helped ? ` · ${sel.helped} helpful` : ''}</span>`);
  const metaHTML = pills.length ? `<div class="sch-meta">${pills.join('')}</div>` : '';
  const stages = typeof HELPER_STAGES !== 'undefined' ? HELPER_STAGES : [['make', 'Make']];
  const editKinds = typeof HELPER_EDIT_KINDS !== 'undefined' ? HELPER_EDIT_KINDS : [['any', 'Any work']];
  const stageOpts = stages.map(([id, label]) => `<option value="${id}"${d.stage === id ? ' selected' : ''}>${esc(label)}</option>`).join('');
  const kindChips = editKinds.map(([k, label]) => {
    const on = (d.kinds || ['any']).includes(k);
    return `<button type="button" class="chl-edit-kind${on ? ' on' : ''}" data-act="skl-kind" data-kind="${k}" aria-pressed="${on}">${esc(label)}</button>`;
  }).join('');
  const exampleHTML = sel?.example ? `<div class="chl-example"><strong>Example in action</strong><span>${esc(sel.example)}</span></div>` : '';
  return `<form class="sch-detail-inner chl-form" id="sklForm" data-skl="${esc(sel?.id || '')}" novalidate>
    ${kitHowHTML('skills')}
    <div class="sch-head">
      <div class="sch-title-area"><input class="chl-name" id="sklName" type="text" maxlength="60" value="${esc(d.name)}" placeholder="Name" aria-label="Name" autocomplete="off"></div>
      <div class="sch-acts"><button type="submit" class="btn primary" id="sklSave"${skillDirty(sel, d) ? '' : ' disabled'}>${sel ? 'Save' : 'Create'}</button><button type="button" class="btn" data-act="kit-ask" data-kit="skills"${sel ? ` data-id="${esc(sel.id)}"` : ''}>${ic('spark', 14)}<span>Ask AI</span></button>${sel ? `<button type="button" class="btn sch-danger-text" data-act="skl-remove" data-skl="${esc(sel.id)}">Remove</button>` : ''}</div>
    </div>
    ${metaHTML}
    <section class="sch-card">
      <div class="sch-sheet-row"><span class="sch-sheet-label" id="sklAutoLabel">Auto-steps in under Autopilot<small class="chl-row-help">${sel?.autopilotAlways ? 'Core Autopilot Skill — guides every autonomous run cleanly.' : 'Autopilot equips this Skill automatically when work matches its stage and kind.'}</small></span><button type="button" class="sch-switch" id="sklAuto" role="switch" aria-checked="${Boolean(d.auto)}" aria-labelledby="sklAutoLabel" data-act="skl-auto"></button></div>
      <div class="sch-sheet-row chl-meta-row"><span class="sch-sheet-label" id="sklAlwaysLabel" title="PenEcho gives it to the agent in every conversation">Always on (every chat &amp; direct Task)</span><button type="button" class="sch-switch" id="sklAlways" role="switch" aria-checked="${Boolean(d.always)}" aria-labelledby="sklAlwaysLabel" data-act="skl-always" title="PenEcho gives it to the agent in every conversation"></button></div>
      <div class="sch-sheet-row chl-meta-row"><label for="sklStage">Lifecycle stage</label><select id="sklStage">${stageOpts}</select></div>
      <div class="chl-kinds-block"><span class="sch-card-label">Kinds of work</span><div class="chl-edit-kinds" role="group" aria-label="Kinds of work">${kindChips}</div></div>
      <div class="chl-applies-block"><label class="sch-card-label" for="sklApplies">Applies when</label><input class="chl-kw-input chl-applies-in" id="sklApplies" type="text" maxlength="260" value="${esc(d.applies || '')}" placeholder="e.g. Building any web page, screen, or UI component" autocomplete="off"></div>
    </section>
    <section class="sch-card">
      <header class="sch-card-head"><label class="sch-card-label" for="sklText">What the agent is told</label></header>
      <textarea class="chl-brief" id="sklText" aria-required="true" maxlength="8000" placeholder="What should the agent do every time this Skill is on?">${esc(d.text)}</textarea>
      ${exampleHTML}
    </section>
    <section class="sch-card">
      <header class="sch-card-head"><label class="sch-card-label" for="sklKeywords">Suggest on keywords</label><span class="chl-kw-opt">Optional</span></header>
      <input class="chl-kw-input" id="sklKeywords" type="text" maxlength="600" value="${esc(d.keywords || '')}" placeholder="e.g. bug, crash, 报错, 崩溃" autocomplete="off">
      <p class="chl-kw-hint">Comma-separated words that suggest this Skill while typing.</p>
    </section>
    <p class="command-error" id="sklError" role="alert" hidden></p>
  </form>`;
}
function skillsRepaint() {
  if (!skillsPageUp() || typeof render !== 'function') return;
  const pane = $('.skl-wrap .sch-list-pane'), top = pane?.scrollTop || 0, active = document.activeElement?.id || '', caret = active && document.activeElement.selectionStart;
  render();
  const next = $('.skl-wrap .sch-list-pane'); if (next) next.scrollTop = top;
  const field = active && /^skl/.test(active) ? document.getElementById(active) : null;
  if (field) { field.focus({ preventScroll:true }); if (typeof caret === 'number' && field.setSelectionRange) field.setSelectionRange(caret, caret); }
}
function openSkills(id) {
  if (typeof closeMenu === 'function') closeMenu();
  const route = { view:'skills', ...(id ? { skill:id } : {}) };
  void loadSkills({ force:true }).then(skillsRepaint);
  if (skillsPageUp()) { S.route = route; if (typeof syncHash === 'function') syncHash(true); render(); return; }
  go(route);
}
function skillLeave(then) {
  const d = SKL.draft, sel = d && d.id !== 'new' ? skillById(d.id) : null;
  if (!d || !skillDirty(sel, d) || (d.id !== 'new' && !sel)) { SKL.draft = null; then(); return; }
  challengerConfirm({ title:'Leave without saving?', words:'What you changed here is not saved yet.', go:'Leave', danger:false, run:async () => { SKL.draft = null; then(); } });
}
async function saveSkill(form) {
  const d = SKL.draft, error = $('#sklError', form), id = form.dataset.skl || '';
  if (!d || SKL.busy) return;
  const say = text => { if (error) { error.hidden = !text; error.textContent = text || ''; } };
  say('');
  if (!d.name.trim()) { say('Give this Skill a name.'); $('#sklName', form)?.focus(); return; }
  if (!d.text.trim()) { say('Write what this Skill tells the agent.'); $('#sklText', form)?.focus(); return; }
  SKL.busy = true;
  const save = $('#sklSave', form); if (save) save.disabled = true;
  try {
    const answer = await api(id ? `/skills/${encodeURIComponent(id)}` : '/skills', {
      method:id ? 'PATCH' : 'POST',
      body:{
        name:d.name.trim(), text:d.text.trim(), keywords:sklParseKeywords(d.keywords),
        always:Boolean(d.always), stage:d.stage || 'make', kinds:d.kinds?.length ? d.kinds : ['any'],
        auto:Boolean(d.auto), applies:String(d.applies || '').trim(),
      },
    });
    takeSkills(answer);
    SKL.draft = null;
    S.route = { view:'skills', skill:answer?.skill?.id || id };
    if (typeof syncHash === 'function') syncHash(true);
    render();
  } catch (failure) {
    say(failure.message);
    if (save) save.disabled = false;
  } finally { SKL.busy = false; }
}
async function setSkillAlways(id, always) {
  const s = skillById(id); if (!s || SKL.busy) return false;
  SKL.busy = true;
  try {
    takeSkills(await api(`/skills/${encodeURIComponent(id)}`, { method:'PATCH', body:{ always:Boolean(always) } }));
    if (SKL.draft?.id === id) {
      SKL.draft.always = Boolean(always);
      if (SKL.draft.base) SKL.draft.base.always = Boolean(always);
    }
    return true;
  } catch (failure) {
    if (typeof toast === 'function') toast(failure.message);
    return false;
  } finally { SKL.busy = false; }
}
ACT['open-skills'] = () => openSkills(S.route?.view === 'skills' ? S.route.skill : undefined);
ACT['new-skill'] = () => skillLeave(() => openSkills('new'));
ACT['skl-reload'] = () => { SKL.error = ''; void loadSkills({ force:true }).then(skillsRepaint); render(); };
ACT['skl-select'] = el => { if (el.dataset.skl !== S.route?.skill) skillLeave(() => openSkills(el.dataset.skl)); };
ACT['skl-filter'] = el => { SKL.kind = el.dataset.kind || 'all'; skillsRepaint(); };
ACT['skl-always'] = el => {
  const form = el.closest('#sklForm'), d = SKL.draft; if (!form || !d) return;
  d.always = !d.always;
  el.setAttribute('aria-checked', String(d.always));
  const save = $('#sklSave', form), sel = form.dataset.skl ? skillById(form.dataset.skl) : null;
  if (save) save.disabled = !skillDirty(sel, d);
};
ACT['skl-auto'] = el => {
  const form = el.closest('#sklForm'), d = SKL.draft; if (!form || !d) return;
  d.auto = !d.auto;
  el.setAttribute('aria-checked', String(d.auto));
  const save = $('#sklSave', form), sel = form.dataset.skl ? skillById(form.dataset.skl) : null;
  if (save) save.disabled = !skillDirty(sel, d);
};
ACT['skl-kind'] = el => {
  const form = el.closest('#sklForm'), d = SKL.draft, k = el.dataset.kind; if (!form || !d || !k) return;
  let next = [...(d.kinds || ['any'])];
  if (k === 'any') next = ['any'];
  else {
    next = next.filter(x => x !== 'any');
    next = next.includes(k) ? next.filter(x => x !== k) : [...next, k];
    if (!next.length) next = ['any'];
  }
  d.kinds = next;
  const save = $('#sklSave', form), sel = form.dataset.skl ? skillById(form.dataset.skl) : null;
  if (save) save.disabled = !skillDirty(sel, d);
  skillsRepaint();
};
ACT['skl-remove'] = el => {
  const s = skillById(el.dataset.skl); if (!s) return;
  challengerConfirm({ title:'Remove this Skill?', name:s.name, words:s.builtIn ? 'It is one of PenEcho’s own, so it can be restored later.' : 'What it tells the agent is removed with it.', go:'Remove', run:async () => {
    takeSkills(await api(`/skills/${encodeURIComponent(s.id)}`, { method:'DELETE' }));
    SKL.draft = null;
    if (skillsPageUp()) { S.route = { view:'skills' }; render(); }
  } });
};
ACT['skl-restore'] = () => challengerConfirm({ title:'Restore PenEcho’s own Skills?', words:'The ones you removed come back, and the ones you changed say what they said at first. Your own are left as they are.', go:'Restore', danger:false, run:async () => {
  takeSkills(await api('/skills/restore', { method:'POST', body:{} }));
  SKL.draft = null;
  if (skillsPageUp()) render();
} });
function scheduleSkillSearch(query) {
  clearTimeout(SKL.searchTimer);
  const q = String(query || '').trim();
  if (!q || q.length < 2 || typeof api !== 'function' || (typeof HOSTED !== 'undefined' && HOSTED)) {
    SKL.searchIds = null; SKL.searchQ = '';
    return;
  }
  const seq = ++SKL.searchSeq;
  SKL.searchTimer = setTimeout(async () => {
    try {
      const res = await api(`/helpers/search?${new URLSearchParams({ q, type:'skill' })}`);
      if (seq !== SKL.searchSeq || SKL.query.trim() !== q) return;
      if (res?.available && Array.isArray(res.skills)) {
        SKL.searchIds = new Set(res.skills.map(x => (typeof x === 'string' ? x : x?.id)).filter(Boolean));
        SKL.searchQ = q;
        skillsRepaint();
      }
    } catch { /* Instant client filter stays active. */ }
  }, 140);
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  const onSklField = e => {
    if (e.target?.id === 'sklSearch') { SKL.query = e.target.value; scheduleSkillSearch(SKL.query); skillsRepaint(); return; }
    const form = e.target?.closest?.('#sklForm'), d = SKL.draft; if (!form || !d) return;
    if (e.target.id === 'sklName') d.name = e.target.value;
    else if (e.target.id === 'sklText') d.text = e.target.value;
    else if (e.target.id === 'sklKeywords') d.keywords = e.target.value;
    else if (e.target.id === 'sklStage') d.stage = e.target.value;
    else if (e.target.id === 'sklApplies') d.applies = e.target.value;
    const save = $('#sklSave', form), sel = form.dataset.skl ? skillById(form.dataset.skl) : null;
    if (save) save.disabled = !skillDirty(sel, d);
    const error = $('#sklError', form); if (error) error.hidden = true;
  };
  document.addEventListener('input', onSklField);
  document.addEventListener('change', onSklField);
  document.addEventListener('submit', e => {
    const form = e.target?.closest?.('#sklForm'); if (!form) return;
    e.preventDefault();
    void saveSkill(form);
  });
}
