// The box of one Line, and handing a Work to the Orchestrator.
// ---------- One Work on a regular Line, sent to the Orchestrator ----------
// It does the job itself or hands parts to subtasks, by the Orchestrator's rules. Not on an Orchestrator Task, where every message
// already is, nor on a subtask, whose part cannot be handed on, nor where no Orchestrator can run (penecho.ai, Quick Tasks).
function lineCanOrchestrate(topic) {
  if ((typeof HOSTED !== 'undefined' && HOSTED) || (typeof EMBED !== 'undefined' && EMBED) || typeof orchPresets !== 'function') return false;
  const p = project(), l = p && !p.quickLines && topic ? lineById(p, topic) : null;
  return Boolean(l && !isOrchLine(l) && !l.orchestratedBy && !l.orchestratedBySlug);
}
const lineOrchChip = c => `<button type="button" class="cmp-orch-btn${c.flags.orch ? ' is-on' : ''}" data-act="cmp-orch" aria-pressed="${Boolean(c.flags.orch)}" title="Autopilot">${ic('orchestrate', 14)}<span>Autopilot</span></button>`;
function lineOrchSendHTML(c) {
  const later = Boolean(c.flags.orchLater), ready = boxReady(c), none = !orchPresets().length;
  const label = later ? 'Add for later' : 'Start with Autopilot';
  const picker = typeof qsOrchAgentHTML === 'function' ? qsOrchAgentHTML() : '';
  return `<span class="cmp-orch-end">${later ? '' : picker}<span class="send-split qs-send-split${later ? '' : ' is-icon-only'}${ready ? ' is-ready' : ''}"><button type="submit" class="send-btn qs-split-main${later ? ' has-word' : ''}" aria-label="${esc(label)}" title="${esc(label)} (Enter)"${none && !later ? ' disabled' : ''}>${later ? `<span>Add for later</span><kbd class="qs-split-key" aria-hidden="true">↵</kbd>` : ic('send', 15)}</button><button type="button" class="send-pick qs-split-pick" data-act="cmp-send-pick" aria-haspopup="menu" aria-label="Start or add for later" title="Start or add for later">${ic('down', 12.5)}</button></span></span>`;
}
ACT['cmp-orch'] = el => {
  const form = el.closest('.composer'), c = comp(form.dataset.comp);
  if (c.flags.orch) { delete c.flags.orch; delete c.flags.orchLater; } else c.flags.orch = true;
  el.classList.toggle('is-on', Boolean(c.flags.orch));
  el.setAttribute('aria-pressed', String(Boolean(c.flags.orch)));
  // Keep computer-wide Autopilot settings warm when Autopilot is toggled on.
  if (c.flags.orch && typeof loadOrchSettings === 'function') loadOrchSettings().then(() => syncComposer(form)).catch(() => {});
  syncComposer(form);
  $('.cmp-input', form).focus();
};
// ---------- A Line's own box: strictly suggestion-only for helpers (Mode 2) ----------
// Existing Line composers never force-fill playbook Skills or Challengers into sends (lineBoxHelpers returns manual picks only).
// #lbauto-${key} renders only the Personal agent's preferences chip when applicable, leaving #suggest-${key} free for live suggestions.
const lineBoxOk = form => Boolean(form && form.dataset.on === 'step' && form.dataset.preview === '1' && form.dataset.sharedNote !== '1'
  && !(typeof HOSTED !== 'undefined' && HOSTED) && !(typeof EMBED !== 'undefined' && EMBED) && $(`#lbauto-${form.dataset.comp}`, form));
const composerHasDraft = c => Boolean(c && (String(c.text || '').trim() || (c.files || []).length || c.flags?.make?.kind));
const lineBoxHasCtx = c => String(c.text || '').trim().length >= 3 || (c.files || []).length > 0 || Boolean(c.flags?.make?.kind);
function coversWholeDraft(val, start, end) {
  const s = String(val || '');
  if (!s.trim()) return false;
  if (typeof start !== 'number' || typeof end !== 'number' || end <= start) return false;
  return !s.slice(0, start).trim() && !s.slice(end).trim();
}
function looksLikeWholeReplacement(prev, next) {
  const a = String(prev || '').trim(), b = String(next || '').trim();
  if (!a || !b || a === b) return false;
  const min = Math.min(a.length, b.length);
  let lcp = 0;
  while (lcp < min && a[lcp] === b[lcp]) lcp++;
  let lcs = 0;
  while (lcs < min - lcp && a[a.length - 1 - lcs] === b[b.length - 1 - lcs]) lcs++;
  if (lcp + lcs >= min) return false;
  if (lcp >= 2 || (lcp >= 1 && lcp >= a.length * 0.5)) return false;
  if (lcp >= 1 && lcs >= 1 && lcp + lcs >= a.length * 0.5) return false;
  if (lcs >= 3 && lcs >= a.length * 0.6) return false;
  return true;
}
function resetComposerDraftState(form, c) {
  if (!form || !c) return;
  delete c.suggestDismissed;
  delete c.suggestState;
  if (form.dataset.on === 'quick-start' && typeof qsResetAutoState === 'function') {
    qsResetAutoState({ clearPa:true });
    if (!c.flags.workflow) delete c.flags.workflows;
  }
}
const lineBoxLive = key => $$('.composer').find(x => x.dataset.comp === key) || null;
const lineBoxAuto = () => ({ skills:[], challengers:[] });
// Existing Line boxes never own or hide the Suggested row.
const lineBoxOwnsSuggest = () => false;
// Settings changed: refresh open Line boxes.
function lineBoxResetAll() {
  for (const form of $$('.composer[data-on="step"]')) {
    lineBoxPaint(form);
  }
}
// Existing Line composers carry ONLY manually picked helpers (never auto-filled).
function lineBoxHelpers(key, c) {
  return {
    skills:[...(c?.flags?.skills || [])],
    challengers:[...(c?.flags?.challengers || [])],
  };
}
function lineBoxRefresh(form) {
  if (!lineBoxOk(form)) return;
  lineBoxPaint(form);
}
function setTaskOptionsHost(host, html) {
  if (!host) return;
  if (!html) {
    host.hidden = true;
    if (host.dataset.sig) { host.dataset.sig = ''; host.innerHTML = ''; }
    return;
  }
  host.hidden = false;
  if (host.dataset.sig !== html) {
    host.dataset.sig = html;
    host.innerHTML = html;
    if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(host);
  }
}
function taskOptionsFitInBar(bar) {
  if (!bar || !bar.clientWidth) return null;
  if (bar.scrollWidth > bar.clientWidth + 1) return false;
  const end = $('.qs-end, .cmp-end', bar);
  if (end && end.scrollWidth > end.clientWidth + 1) return false;
  const agent = $('.orch-agent-name', bar);
  if (agent && agent.scrollWidth > agent.clientWidth + 1) return false;
  const rectOf = el => typeof pageRect === 'function' ? pageRect(el) : el.getBoundingClientRect();
  const barRect = rectOf(bar);
  if (barRect && barRect.width > 0) {
    const padR = parseFloat(typeof getComputedStyle === 'function' ? getComputedStyle(bar).paddingRight : 0) || 0;
    const edge = barRect.right - padR + 1;
    for (const child of bar.children) {
      if (child.hidden) continue;
      const r = rectOf(child);
      if (r && r.width > 0 && r.right > edge) return false;
    }
  }
  return true;
}
function placeTaskOptions(form, strip, inline, html, { preferStrip = false, fromFit = false } = {}) {
  const bar = form && $('.cmp-bar', form);
  if (!html) {
    setTaskOptionsHost(strip, '');
    setTaskOptionsHost(inline, '');
    if (form) delete form.dataset.optFit;
    if (!fromFit && bar && bar.clientWidth && typeof fitBar === 'function') { delete bar.dataset.fit; fitBar(form); }
    return;
  }
  if (!inline) {
    setTaskOptionsHost(strip, html);
    return;
  }
  if (!bar || !bar.clientWidth) {
    if (preferStrip) {
      setTaskOptionsHost(inline, '');
      setTaskOptionsHost(strip, html);
    } else {
      setTaskOptionsHost(strip, '');
      setTaskOptionsHost(inline, html);
    }
    if (form) delete form.dataset.optFit;
    return;
  }
  const endEl = $('.qs-end, .cmp-end', bar);
  const fitKey = `${bar.clientWidth}|${preferStrip ? 1 : 0}|${html}|${endEl?.textContent || ''}`;
  if (form.dataset.optFit === fitKey) return;
  if (preferStrip) {
    setTaskOptionsHost(inline, '');
    setTaskOptionsHost(strip, html);
  } else {
    setTaskOptionsHost(strip, '');
    setTaskOptionsHost(inline, html);
    if (taskOptionsFitInBar(bar) === false) {
      setTaskOptionsHost(inline, '');
      setTaskOptionsHost(strip, html);
    }
  }
  form.dataset.optFit = fitKey;
  if (!fromFit && typeof fitBar === 'function') { delete bar.dataset.fit; fitBar(form); }
}
function syncTaskOptionsForForm(form, opts = {}) {
  if (!form) return;
  if (form.dataset.on === 'quick-start' && typeof qsPaintAutoStrip === 'function') qsPaintAutoStrip(opts);
  else if (form.dataset.on === 'step') lineBoxPaint(form, opts);
}
function lineBoxPaint(form, { fromFit = false } = {}) {
  const key = form?.dataset?.comp, host = key && $(`#lbauto-${key}`, form), inline = key && $(`#lbinline-${key}`, form);
  if (!host) return;
  const c = comp(key), p = project(), l = p && c.flags.topic ? lineById(p, c.flags.topic) : null;
  const hide = () => placeTaskOptions(form, host, inline, '', { fromFit });
  const asNote = form.dataset.noteFirst === '1' || c.flags.prefer === 'note' || Boolean(S.noteOnly);
  if (!lineBoxOk(form) || asNote || c.sending) return hide();
  const wfHere = typeof workflowsHere === 'function' ? workflowsHere() : !(typeof HOSTED !== 'undefined' && HOSTED);
  if (wfHere && typeof loadWorkflows === 'function' && typeof WF !== 'undefined' && !WF.loaded && !WF.promise) {
    void loadWorkflows().then(() => lineBoxResetAll());
  }
  const wfOn = typeof wfLineEnabled === 'function' ? wfLineEnabled(p, l) : true;
  const pickedWf = wfOn ? String(c?.flags?.workflow || '').trim() : '';
  const wfChip = wfHere
    ? (typeof wfStripChipHTML === 'function'
      ? wfStripChipHTML({ on:wfOn, pickedId:pickedWf, toggleAct:'lb-wf-toggle', clearAct:'lb-wf-clear', pickAct:'lb-wf-pick', scope:'this Task' })
      : `<button type="button" class="pa-chip is-toggle wf-chip${wfOn ? ' is-on' : ''}" data-act="lb-wf-toggle" aria-pressed="${wfOn}">${ic('workflow', 13)}<span>Workflows</span></button>`)
    : '';
  const mine = l && typeof paLineBoxChipHTML === 'function' ? paLineBoxChipHTML(p, l, c) : '';
  // A study Task's own chip (study.js): only on a study Task.
  const studyChip = l && l.pageType === 'study' && typeof studyLineBoxChipHTML === 'function' ? String(studyLineBoxChipHTML(p, l) || '') : '';
  const chosenS = Array.isArray(c?.flags?.skills) ? c.flags.skills.filter(x => x && x.id && x.name) : [];
  const chosenC = Array.isArray(c?.flags?.challengers) ? c.flags.challengers.filter(x => x && x.id && x.name) : [];
  const chip = (kind, item) => `<span class="qs-auto-chip is-${kind === 'skill' ? 'skill' : 'second'}">${ic(kind, 12)}<span>${esc(item.name)}</span><button type="button" class="qs-auto-x" data-act="lb-chip-drop" data-kind="${kind}" data-id="${esc(item.id)}" aria-label="Remove ${esc(item.name)}" title="Remove">${ic('x', 11)}</button></span>`;
  const clearable = chosenS.length > 0 || chosenC.length > 0;
  const html = wfChip
    + mine
    + studyChip
    + chosenS.map(s => chip('skill', s)).join('')
    + chosenC.map(x => chip('challenger', x)).join('')
    + (clearable ? '<button type="button" class="qs-auto-clear" data-act="lb-auto-clear" title="Remove hand-picked Skills and Challengers">Clear</button>' : '');
  placeTaskOptions(form, host, inline, html, { preferStrip:(chosenS.length + chosenC.length) > 1, fromFit });
}
ACT['lb-wf-toggle'] = el => {
  const form = el?.closest?.('.composer'); if (!form) return;
  const key = form.dataset.comp, c = comp(key), p = project(), l = p && c.flags.topic ? lineById(p, c.flags.topic) : null;
  const cur = typeof wfLineEnabled === 'function' ? wfLineEnabled(p, l) : true;
  const next = !cur;
  if (!next && c?.flags?.workflow) delete c.flags.workflow;
  if (typeof setLineWorkflowsEnabled === 'function') void setLineWorkflowsEnabled(p, l, next);
  else if (l) l.workflows = next;
  lineBoxPaint(form);
};
ACT['lb-wf-clear'] = el => {
  const form = el?.closest?.('.composer'); if (!form) return;
  const c = comp(form.dataset.comp);
  if (c?.flags?.workflow) delete c.flags.workflow;
  if (typeof rememberBoxes === 'function') rememberBoxes();
  lineBoxPaint(form);
};
ACT['lb-wf-pick'] = el => {
  const form = el?.closest?.('.composer'); if (!form) return;
  if (typeof openWorkflowMenu === 'function') void openWorkflowMenu(el, form);
};
ACT['lb-chip-drop'] = el => {
  const form = el?.closest?.('.composer'); if (!form) return;
  const key = form.dataset.comp, c = comp(key), kind = el.dataset.kind, id = el.dataset.id;
  if (!kind || !id) return;
  if (kind === 'skill') {
    const next = (Array.isArray(c?.flags?.skills) ? c.flags.skills : []).filter(x => x.id !== id);
    if (typeof setBoxSkills === 'function') setBoxSkills(key, next);
    else { if (next.length) c.flags.skills = next; else delete c.flags.skills; lineBoxPaint(form); }
  } else if (kind === 'challenger') {
    const next = (Array.isArray(c?.flags?.challengers) ? c.flags.challengers : []).filter(x => x.id !== id);
    if (typeof setBoxChallengers === 'function') setBoxChallengers(key, next);
    else { if (next.length) c.flags.challengers = next; else delete c.flags.challengers; lineBoxPaint(form); }
  }
};
ACT['lb-auto-clear'] = el => {
  const form = el?.closest?.('.composer'); if (!form) return;
  const key = form.dataset.comp, c = comp(key);
  const before = {
    skills: Array.isArray(c?.flags?.skills) ? [...c.flags.skills] : [],
    challengers: Array.isArray(c?.flags?.challengers) ? [...c.flags.challengers] : [],
  };
  if (!before.skills.length && !before.challengers.length) return;
  if (before.skills.length) {
    if (typeof setBoxSkills === 'function') setBoxSkills(key, []);
    else delete c.flags.skills;
  }
  if (before.challengers.length) {
    if (typeof setBoxChallengers === 'function') setBoxChallengers(key, []);
    else delete c.flags.challengers;
  }
  lineBoxPaint(form);
  $('.cmp-input', form)?.focus({ preventScroll:true });
  toast('Cleared for this message', { label:'Undo', tag:`lb-clear:${key}`, fn:() => {
    const live = lineBoxLive(key);
    if (before.skills.length) {
      if (typeof setBoxSkills === 'function') setBoxSkills(key, before.skills);
      else c.flags.skills = before.skills;
    }
    if (before.challengers.length) {
      if (typeof setBoxChallengers === 'function') setBoxChallengers(key, before.challengers);
      else c.flags.challengers = before.challengers;
    }
    if (live) lineBoxPaint(live);
  } });
};
const lineBoxStripShown = () => false;
const composerSlashWorkflow = rawText => {
  if (typeof parseSlashWorkflow === 'function') return parseSlashWorkflow(rawText);
  const trimmed = String(rawText ?? '').trim();
  const m = trimmed.match(/^\/goal(?:[\s\u00a0]+([\s\S]*))?$/i);
  return m ? { matched:true, workflow:'goal-loop', text:String(m[1] || '').trim() } : { matched:false, workflow:'', text:trimmed };
};
// Start, or Add for later: an Ask Not sent yet that runs with the Orchestrator's rules when Run is pressed.
function orchestrateOnLine(form, later = false) {
  const key = form.dataset.comp, c = comp(key), p = project(), rawText = c.text.trim();
  const slashWf = composerSlashWorkflow(rawText);
  const text = slashWf.matched ? slashWf.text : rawText;
  if (c.sending || form.dataset.busy || form.dataset.awaitingSave === '1') return;
  if (slashWf.matched && !text && !c.files.length) {
    if (typeof toast === 'function') toast(typeof slashWorkflowHint === 'function' ? slashWorkflowHint(slashWf.workflow) : 'Say what Goal Loop should achieve after /goal.');
    $('.cmp-input', form)?.focus();
    return;
  }
  if (!text && !c.files.length) { $('.cmp-input', form).focus(); return; }
  if (composerHasPendingSave(c)) return runAfterPendingSaves(form, () => orchestrateOnLine(form, later));
  const here = lineById(p, S.route.line); if (!here) return;
  const chosen = later ? null : orchChosen();
  if (!later && !chosen) { ACT['open-agents']?.(); return; }
  const took = takeBox(key);
  if (slashWf.matched) { took.text = text; took.workflows = true; took.workflow = slashWf.workflow; }
  if (!later && !here.running) here.starting = true;
  const e = showAtOnce(p, { kind:'ask', text, took, here, sent:!later, orchestrate:true });
  return saveBehind(e, key, took, async line => {
    const attachments = took.files.length ? await uploadFiles(p, took.files) : [];
    const saved = await api(`${pathFor(p.id)}/unsent`, { method:'POST', body:{ text, attachments, refers:took.refers.map(r => savedId(r.step)), topic:line, orchestrate:true, ...(took.make ? { make:took.make } : {}), ...challengersSent(took), ...(later ? {} : { run:true, preset:chosen.id }) } });
    if (saved.runError) toast(saved.runError);
    return saved;
  });
}
// The other way out of the box has a key too: Command+Enter on a Mac, Ctrl+Enter elsewhere.
const MAC_KEYS = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
const MOD_ENTER = MAC_KEYS ? '⌘↵' : 'Ctrl ↵';
ACT['cmp-send-pick'] = el => {
  const form = el.closest('.composer'), c = comp(form.dataset.comp), asNote = c.flags.prefer === 'note';
  if (form.dataset.on === 'step' && c.flags.orch) {
    const later = Boolean(c.flags.orchLater), pick = on => { if (on) c.flags.orchLater = true; else delete c.flags.orchLater; syncComposer(form); $('.cmp-input', form).focus(); };
    openMenu(el, [
      { label:'Start', icon:'play', on:!later, key:later ? MOD_ENTER : '↵', fn:() => pick(false) },
      { label:'Add for later', icon:'plus', on:later, key:later ? '↵' : MOD_ENTER, fn:() => pick(true) },
    ], { align:'right' });
    return;
  }
  const choose = note => { c.preferVersion = (c.preferVersion || 0) + 1; if (note) c.flags.prefer = 'note'; else delete c.flags.prefer; const live = $$('.composer').find(x => x.dataset.comp === form.dataset.comp) || form; syncComposer(live); $('.cmp-input', live).focus(); };
  openMenu(el, [
    { label:'Send to AI', icon:'send', on:!asNote, key:asNote ? MOD_ENTER : '↵', fn:() => choose(false) },
    { label:'Save as note', icon:'note', on:asNote, key:asNote ? '↵' : MOD_ENTER, fn:() => choose(true) },
  ], { align:'right' });
};
// The things that go into a message, and what to make, behind one +, grouped by category. Typing / still opens the quick starts.
function composerPlusMenuItems(form, anchor, { attachFn, canvasFn = null, includeMake = true, includeWorkflow = true } = {}) {
  const attach = [
    ...(attachFn ? [{ label:'Add images or files', icon:'clip', fn:attachFn }] : []),
    ...(canvasFn ? [{ label:'Add new canvas', icon:'canvas', fn:canvasFn }] : []),
    ...(includeMake && form && typeof meetcuePlusItems === 'function' ? meetcuePlusItems(form) : []),
  ];
  const create = includeMake && form && typeof makePlusItems === 'function'
    ? makePlusItems(form).filter(it => !it.sep)
    : [];
  const helpers = [
    ...(includeWorkflow && form && typeof workflowPlusItems === 'function' ? workflowPlusItems(form, anchor) : []),
    ...(form && typeof challengerPlusItems === 'function' ? challengerPlusItems(form, anchor) : []),
    ...(form && typeof skillPlusItems === 'function' ? skillPlusItems(form, anchor) : []),
  ].filter(it => !it.sep);
  const groups = [
    { group:'Attach', items:attach },
    { group:'Create', items:create },
    { group:'Helpers', items:helpers },
  ].filter(g => g.items.length > 0);
  return groups.length > 1 ? groups : (groups[0]?.items || []);
}
ACT['cmp-plus'] = el => {
  const form = el.closest('.composer');
  if (form?.dataset.on === 'newline' && form.closest?.('.qs-dock')?.querySelector?.('#qsAdd') && typeof qsSetAddOpen === 'function') {
    qsSetAddOpen(!QS.addOpen, { focus:false });
    return;
  }
  const whole = form.dataset.preview === '1', later = act => () => setTimeout(() => ACT[act](el), 0);
  openMenu(el, composerPlusMenuItems(form, el, {
    attachFn:() => ACT['cmp-attach'](el),
    canvasFn:whole && can('canvas') ? later('cmp-draw') : null,
    includeMake:whole,
  }));
};
// Saved on the line as a note, or as the first thing on a new line. Nothing is copied and no agent is told.
// It is on the line at once; the folder is written behind it.
function saveNote(form) {
  const key = form.dataset.comp, c = comp(key), p = project(), text = c.text.trim();
  if (c.sending || form.dataset.awaitingSave === '1') return;
  if (!text && !c.files.length) { $('.cmp-input', form).focus(); return; }
  if (composerHasPendingSave(c)) return runAfterPendingSaves(form, () => saveNote(form));
  const here = form.dataset.on === 'step' ? lineById(p, S.route.line) : null, place = here ? {} : { ...targetBody(p, boxTarget(c, p)), ...embedCanvas() };
  const took = takeBox(key), e = showAtOnce(p, { kind:'note', text, took, here, offMain:Boolean(place.offMain) });
  saveBehind(e, key, took, async line => {
    if (form.dataset.sharedNote === '1') {
      const response = await hostedSendNote({ topic:here ? line : 'new', text }, took.files);
      const saved = await response.json();
      if (!response.ok) throw new Error(saved.error);
      return saved;
    }
    const attachments = took.files.length ? await uploadFiles(p, took.files) : [];
    if (!here) await embedCanvasReady();
    return api(`${pathFor(p.id)}/yours`, { method:'POST', body:{ kind:'note', text, attachments, refers:took.refers.map(r => savedId(r.step)), topic:here ? line : 'new', ...place } });
  });
}
