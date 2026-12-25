// Pasting a table or a long text, and MeetCue in the box.
// ---------- Pasting: a table from Excel is one file, and so is a long text when something is chosen ----------
const LONG_PASTE = 1500;
function tableOf(text) {
  const rows = String(text).replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
  if (rows.length < 2 || !rows.every(r => r.includes('\t'))) return null;
  const cells = rows.map(r => r.split('\t')), cols = Math.max(...cells.map(r => r.length));
  if (cols < 2) return null;
  const csv = cells.map(r => r.map(v => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',')).join('\n') + '\n';
  return { csv, rows:rows.length, cols };
}
let makePasteSeq = 0;
function pastedFile(key, text) {
  const c = comp(key), table = tableOf(text), words = String(text).trim().split(/\s+/).length;
  if (!table && (text.length < LONG_PASTE || !c.flags.make)) return false;
  const n = ++makePasteSeq;
  const file = table ? new File([table.csv], `table-${n}.csv`, { type:'text/csv' }) : new File([text], `pasted-${n}.md`, { type:'text/markdown' });
  addFiles(key, [file]);
  const added = c.files[c.files.length - 1];
  if (added?.name === file.name) added.label = table ? `Table · ${table.rows} rows × ${table.cols} columns` : `Pasted text · ${words} words`;
  syncComposer(liveBox(key));
  return true;
}
// Called from the box's paste: true when the paste became a file.
function makePaste(form, e) {
  if (!chipsHere(form) || !can('files') || e.clipboardData?.files?.length) return false;
  const text = e.clipboardData?.getData('text/plain') || '';
  if (!text || !(tableOf(text) || (text.length >= LONG_PASTE && makeBox(form).flags.make))) return false;
  e.preventDefault();
  return pastedFile(form.dataset.comp, text);
}
ACT['make-paste'] = async el => {
  const form = el.closest('.composer'), key = form.dataset.comp, ta = $('.cmp-input', form);
  let text = '';
  try { text = await navigator.clipboard.readText(); } catch { /* The browser asks first, or says no. */ }
  if (text && pastedFile(key, text)) return;
  if (text) { const c = comp(key); c.text = [c.text.trim(), text].filter(Boolean).join('\n\n'); ta.value = c.text; syncComposer(form); }
  else toast(`Copy it, then press ${MAC_KEYS ? '⌘V' : 'Ctrl+V'} here.`);
  ta.focus();
};
// The file picker takes only what was asked for, this once.
const GIVE_ACCEPT = { sheet:'.xlsx,.xls,.csv,.tsv', photo:'image/*' };
document.addEventListener('click', e => {
  const attach = e.target.closest?.('[data-act="cmp-attach"]'), pick = $('#filePick');
  if (attach && pick) pick.accept = GIVE_ACCEPT[attach.dataset.give] || '';
}, true);
addEventListener('focus', () => { const pick = $('#filePick'); if (pick?.accept) setTimeout(() => { pick.accept = ''; }, 300); });

// ---------- Make with AI, at the end of a line: the box opens on the five ----------
ACT['line-make'] = () => {
  const form = $('.lp-dock .composer'); if (!form) return;
  const c = makeBox(form);
  if (!c.flags.make) c.panel = c.panel === 'pick' ? null : 'pick';
  syncComposer(form);
  form.scrollIntoView({ block:'nearest', behavior:reducedMotion() ? 'auto' : 'smooth' });
  $('.cmp-input', form).focus();
};
// The tag on an Ask picks the same choice again.
ACT['make-again'] = el => {
  const form = $('.lp-dock .composer') || activeComposer(); if (!form || !makeOffered(el.dataset.kind)) return;
  chooseMake(form, el.dataset.kind, el.dataset.sub, el.dataset.color);
};
const makeTagHTML = s => (s.make && MAKES[s.make.kind] ? !makeOffered(s.make.kind) ? `<span class="lp-make-tag">${ic(MAKES[s.make.kind].icon, 14)}<span>${esc(makeWords(s.make))}</span></span>` : `<button type="button" class="lp-make-tag" data-act="make-again" data-kind="${esc(s.make.kind)}" data-sub="${esc(s.make.sub || '')}"${s.make.color ? ` data-color="${esc(s.make.color)}"` : ''} title="Choose ${esc(makeWords(s.make))} again">${ic(MAKES[s.make.kind].icon, 14)}<span>${esc(makeWords(s.make))}</span></button>` : '');

// ---------- MeetCue in the box ----------
// Not linked: say so, and link. Linked: the meetings, and one click adds it to this line as a meeting node (from the home, as a line of its own).
const MC_BOX = 12;
let mcBoxWatch = 0;
ACT['make-meetcue'] = el => {
  const form = makeFormOf(el); if (!form) return;
  const c = makeBox(form);
  if (form.dataset.on === 'orchestrator') return mcPickMeeting(form.dataset.comp);
  if (c.panel === 'meetcue' && !el.closest('.cmp-kinds')) { c.panel = null; redrawBox(form.dataset.comp); return; }
  delete c.flags.make; c.panel = 'meetcue';
  redrawBox(form.dataset.comp, { focus:false });
  if (mcState() !== 'on' || !MC.meetings) loadMeetcue().then(() => redrawMeetcueBoxes());
};
function redrawMeetcueBoxes() {
  for (const form of $$('.composer')) {
    const c = S.comp[form.dataset.comp];
    if (c?.panel === 'meetcue') {
      if (isQuickAddForm(form) && typeof qsRefreshAddPanel === 'function') qsRefreshAddPanel(form, { force:true });
      else syncComposer(form);
    }
  }
}
function mcBoxHTML(form) {
  const state = mcState(), head = `<div class="cmp-mc-head">${mcGlyph(20)}<strong>MeetCue</strong>${closeX('Close MeetCue', isQuickAddForm(form) ? 'qs-mc-close' : 'make-close')}</div>`;
  if (MC.loading && !MC.meetings) return `<div class="cmp-mc">${head}<p class="cmp-mc-say" role="status">Getting your meetings…</p></div>`;
  if (state === 'problem') return `<div class="cmp-mc">${head}<p class="cmp-mc-say" role="status">MeetCue is not answering.<button type="button" class="btn sm" data-act="make-mc-retry">Try again</button></p></div>`;
  const p = project(), l = form.dataset.on === 'step' ? lineById(p, S.route.line) : null;
  const onLine = new Set((l?.stations || []).filter(s => s.kind === 'meeting' && s.meetingId).map(s => s.meetingId));
  const rowHTML = m => {
    const ready = m.minutes_ready !== false, here = onLine.has(m.id), isEx = Boolean(m.example || (typeof mcIsExample === 'function' && mcIsExample(m.id)));
    return `<button type="button" class="cmp-mc-row ${here ? 'on' : ''}" data-act="make-mc-add" data-m="${esc(m.id)}" ${ready ? '' : 'disabled'}><span class="cmp-mc-ic">${typeof mcGlyph === 'function' ? mcGlyph(16) : ic('meetcue', 15)}</span><span class="cmp-mc-text"><strong>${esc(m.title || 'Meeting')}${isEx ? '<span class="mc-ex-tag">Example</span>' : ''}</strong><small>${esc(ready ? [mcWhen(m.started_at), mcLong(m.duration_ms)].filter(Boolean).join(' · ') : 'No minutes yet')}</small></span>${here ? `<span class="cmp-mc-here">${ic('check', 14)}On this task</span>` : ''}</button>`;
  };
  const examples = typeof MC_EXAMPLES !== 'undefined' && Array.isArray(MC_EXAMPLES) ? MC_EXAMPLES : [];
  if (state === 'out' || state === 'off') {
    const button = state === 'out' ? '<button type="button" class="btn sm primary" data-act="meetcue-sign-in">Sign in to PenEcho Cloud</button>'
      : MC.status?.available === false ? '' : '<button type="button" class="btn sm primary" data-act="make-mc-link">Link MeetCue</button>';
    const exBlock = examples.length ? `<div class="cmp-mc-ex-head">Try with example meetings</div><div class="cmp-mc-list">${examples.map(rowHTML).join('')}</div>` : '';
    return `<div class="cmp-mc">${head}<p class="cmp-mc-say">${state === 'out' ? 'Sign in to connect your MeetCue meetings, or try an example below.' : 'Link MeetCue for your own meetings, or try an example below.'}${button}</p>${exBlock}</div>`;
  }
  if (state === 'wait' || !MC.meetings) return `<div class="cmp-mc">${head}<p class="cmp-mc-say" role="status">Getting your meetings…</p></div>`;
  const list = MC.meetings.slice(0, MC_BOX);
  const rows = list.length ? list.map(rowHTML).join('')
    : (examples.length ? `<div class="cmp-mc-ex-head">No meetings yet · Try an example</div>${examples.map(rowHTML).join('')}` : '<p class="cmp-mc-say">No meetings yet.</p>');
  return `<div class="cmp-mc">${head}<div class="cmp-mc-list">${rows}</div>${MC.meetings.length > MC_BOX ? '<button type="button" class="link cmp-mc-all" data-act="open-meetcue">All meetings</button>' : ''}</div>`;
}
ACT['make-mc-retry'] = () => { MC.problem = false; loadMeetcue().then(redrawMeetcueBoxes); redrawMeetcueBoxes(); };
// Linking happens on penecho.ai. The box keeps looking while it is open, and shows the meetings once it is done.
ACT['make-mc-link'] = async () => {
  const origin = S.cloudAccount?.origin || (await loadCloudAccount())?.origin;
  if (!origin) { toast('PenEcho Cloud is not answering.'); return; }
  window.open(`${origin}/dashboard.html#meetcue`, '_blank', 'noopener');
  const started = Date.now();
  clearInterval(mcBoxWatch);
  mcBoxWatch = setInterval(async () => {
    const open = Object.values(S.comp).some(c => c.panel === 'meetcue');
    if (Date.now() - started > 5 * 60 * 1000 || !open) { clearInterval(mcBoxWatch); return; }
    if (document.hidden) return;
    try { if ((await api('/meetcue')).linked) { clearInterval(mcBoxWatch); await loadMeetcue(); redrawMeetcueBoxes(); } } catch { /* The next look may answer. */ }
  }, 4000);
};
ACT['make-mc-add'] = async el => {
  const form = makeFormOf(el); if (!form) return;
  const c = makeBox(form), m = typeof mcFindMeeting === 'function' ? mcFindMeeting(el.dataset.m) : (MC.meetings || []).find(x => x.id === el.dataset.m);
  if (!m) return;
  let p = null;
  if (form?.dataset.on === 'quick-start' && typeof qsResolveTargetState === 'function') {
    try { p = await qsResolveTargetState(); } catch (error) { toast(mcSay(error)); return; }
  } else {
    p = project();
  }
  if (!p) return;
  c.panel = null;
  if (isQuickAddForm(form) && typeof qsSetAddOpen === 'function') qsSetAddOpen(false, { focus:false });
  redrawBox(form.dataset.comp, { focus:false });
  const l = form.dataset.on === 'step' ? lineById(p, S.route.line) : null;
  if (l) { await mcAddNodeToLine(p, l, m); return; }
  // From the home or Quick Start: the meeting is a line of its own in the chosen project.
  try {
    const made = await api(`${pathFor(p.id)}/meetings`, { method:'POST', body:{ meetingId:m.id } });
    mcRememberLink(m.id, { projectId:p.id, projectName:p.name, color:p.color || '', slug:made.slug, title:m.title || made.slug, status:'waiting', ownLine:true, step:'', updatedAt:Date.now() });
    await mcOpenLine(p.id, made.slug);
    if (made.existed) toast('Already in this project');
    refreshMcLinks();
  } catch (error) { toast(mcSay(error)); }
};
