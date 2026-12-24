// Skills in the box and on a Line.
// ---------- In a box: the + menu and the chip ----------
const skillForm = key => $$('.composer').find(x => x.dataset.comp === key) || null;
const skillBoxOk = form => Boolean(form && skillsHere() && form.dataset.sharedNote !== '1' && form.dataset.on !== 'markup');
function skillPlusItems(form, anchor) {
  if (!skillBoxOk(form)) return [];
  void loadSkills();
  const chosen = boxSkills(comp(form.dataset.comp));
  const alone = !(typeof challengerBoxOk === 'function' && challengerBoxOk(form));
  return [...(alone ? [{ sep:true }] : []), { label:'Skill', icon:'skill', on:chosen.length > 0, fn:() => setTimeout(() => openSkillMenu(anchor, form), 0) }];
}
async function openSkillMenu(anchor, form) {
  const key = form?.dataset?.comp; if (!key) return;
  if (!SKL.loaded || SKL.error || SKL.promise || Date.now() - SKL.at >= 5000) await loadSkills({ maxAge:5000 });
  const live = skillForm(key) || form;
  if (!anchor?.isConnected) anchor = live.querySelector?.('.cmp-plus, [data-act="orch-attach"], [data-act="qs-plus"]') || live;
  if (!anchor?.isConnected || !skillsHere()) return;
  const chosen = boxSkills(comp(key)), full = chosen.length >= SKL_MOST, list = SKL.list || [];
  openMenu(anchor, [
    ...(list.length ? [{ head:'The agent follows these' }] : []),
    ...list.map(x => { const on = chosen.some(y => y.id === x.id); return x.always ? { label:x.name, on:true, disabled:true, badge:'Always on' } : { label:x.name, on, disabled:!on && full, fn:() => toggleBoxSkill(key, x) }; }),
    ...(typeof EMBED !== 'undefined' && EMBED ? [] : [...(list.length ? [{ sep:true }] : []), { label:'Manage skills', icon:'gear', fn:() => openSkills() }]),
  ], { className:'chl-menu skl-menu' });
}
function setBoxSkills(key, next) {
  const c = comp(key);
  if (next.length) c.flags.skills = next; else delete c.flags.skills;
  if (typeof rememberBoxes === 'function') rememberBoxes();
  const live = skillForm(key);
  if (!live) return;
  syncComposer(live);
  if (typeof qsRefreshAddPanel === 'function' && live.closest?.('.qs-dock, #qsRoot') && $('#qsAdd')) qsRefreshAddPanel(live, { force:true });
  $('.cmp-input', live)?.focus({ preventScroll:true });
}
function toggleBoxSkill(key, x) {
  const chosen = boxSkills(comp(key)), on = chosen.some(y => y.id === x.id);
  setBoxSkills(key, on ? chosen.filter(y => y.id !== x.id) : [...chosen, { id:x.id, name:x.name }].slice(0, SKL_MOST));
}
function skillChipHTML(c) {
  const chosen = boxSkills(c);
  if (!chosen.length || !skillsHere()) return '';
  return `<div class="cmp-chl cmp-skl"><button type="button" class="cmp-chl-open" data-act="skl-pick" title="The agent follows it in this Run">${ic('skill', 14)}<strong>Skill</strong><span>${esc(skillNames(chosen))}</span></button><button type="button" class="icon-btn tiny" data-act="skl-clear" aria-label="Remove the Skill" title="Remove">${ic('x', 14)}</button></div>`;
}
const skillFormOf = el => el?.closest?.('.composer') || el?.closest?.('.qs-dock')?.querySelector?.('.composer') || null;
ACT['skl-pick'] = el => { const form = skillFormOf(el); if (form && !kitOpenTab(form, 'skills')) openSkillMenu(el, form); };
ACT['skl-clear'] = el => { const form = skillFormOf(el); if (form) setBoxSkills(form.dataset.comp, []); };
ACT['wf-pick'] = el => { const form = skillFormOf(el); if (form && !kitOpenTab(form, 'workflows')) void openWorkflowMenu(el, form); };
ACT['wf-clear'] = el => { const form = skillFormOf(el); if (form) setBoxWorkflow(form.dataset.comp, ''); };

// ---------- On a Line ----------
function skillTagHTML(s) {
  if (s.kind !== 'ask' || s.challenge || !s.skills?.length) return '';
  const inner = `${ic('skill', 14)}<span>${esc(`Skill · ${s.skills.join(', ')}`)}</span>`;
  return skillsHere() && !(typeof EMBED !== 'undefined' && EMBED)
    ? `<button type="button" class="lp-make-tag lp-chl-tag" data-act="open-skill" data-skl-name="${esc(s.skills[0])}" title="The agent follows it in this Run">${inner}</button>`
    : `<span class="lp-make-tag lp-chl-tag is-still" title="The agent follows it in this Run">${inner}</span>`;
}
ACT['open-skill'] = async el => {
  const name = String(el.dataset.sklName || '').toLowerCase();
  const id = String(el.dataset.sklId || '');
  const list = await loadSkills({ force:true });
  const hit = (id && (list || []).find(s => s.id === id)) || (list || []).find(s => s.name.toLowerCase() === name);
  openSkills(hit?.id);
};
