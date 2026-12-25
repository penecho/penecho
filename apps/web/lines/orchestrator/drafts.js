// Drafts kept in the browser, and the box.
function openOrchDraftDB() {
  if (!orchDraftDB) orchDraftDB = new Promise((resolve, reject) => {
    const request = indexedDB.open('penecho-orchestrator-draft-files', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); orchDraftDB = null; };
      // A closed tab leaves no sessionStorage manifest. Reclaim old unclaimed
      // copies without reading their contents or expiring this tab's saved draft.
      const session = orchFileSession();
      if (session) {
        const kept = new Set([...Object.values(S.comp), ...orchStored()].flatMap(c => c.files.map(f => f.draftKey)));
        const files = db.transaction('files', 'readwrite').objectStore('files');
        const old = files.openKeyCursor(IDBKeyRange.upperBound(String(Date.now() - 30 * 86400000)));
        old.onsuccess = () => {
          const cursor = old.result;
          if (!cursor) return;
          if (!String(cursor.key).includes(`-${session}-`) && !kept.has(cursor.key)) files.delete(cursor.key);
          cursor.continue();
        };
      }
      resolve(db);
    };
  }).catch(error => { orchDraftDB = null; throw error; });
  return orchDraftDB;
}
async function orchDraftFile(mode, work) {
  const db = await openOrchDraftDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', mode), request = work(tx.objectStore('files'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || new Error('Could not keep the draft attachment.'));
  });
}
function keepOrchFile(file) {
  const key = file.draftKey = `${Date.now()}-${orchFileSession()}-${orchRequestId()}`;
  const write = orchDraftFile('readwrite', store => store.put(file.blob, key)).catch(() => {
    if (file.draftKey !== key) return;
    delete file.draftKey;
    toast(`Keep this page open to send ${file.name}. Its draft copy could not be saved.`);
  }).finally(() => orchFileWrites.delete(write));
  orchFileWrites.add(write);
  return write;
}
function forgetOrchFile(file) {
  const key = file.draftKey;
  if (!key) return;
  delete file.draftKey;
  orchDraftFile('readwrite', store => store.delete(key)).catch(() => {});
}
async function restoreOrchFile(file) {
  const blob = await orchDraftFile('readonly', store => store.get(file.draftKey));
  if (!blob) throw new Error(`Reattach ${file.name} to send this job. Its draft copy is unavailable.`);
  file.blob = blob;
  if (file.type?.startsWith('image/')) file.url = URL.createObjectURL(blob);
}
const orchCantAdd = () => toast(HOSTED?.shared ? 'Only words can be added from a shared link.' : 'Add files in PenEcho on a computer.');
function orchBoxFile(f) {
  const isImage = Boolean(f.type?.startsWith('image/')), awaiting = isImage && typeof isPendingDrawingFile === 'function' && isPendingDrawingFile(orchBoxKey(), f);
  const thumbSrc = typeof boxThumbUrl === 'function' ? boxThumbUrl(f) : String(f.thumbUrl || f.url || '');
  const picture = Boolean(thumbSrc && isImage && !awaiting);
  const loadedCls = thumbSrc.startsWith('blob:') || (typeof PRELOADED_THUMB_URLS !== 'undefined' && PRELOADED_THUMB_URLS.has(thumbSrc)) ? ' class="is-loaded"' : '';
  const thumb = picture ? `<button type="button" class="orch-file-pic" data-act="orch-preview" data-file="${f.id}" aria-label="Preview ${esc(f.name)}" title="Preview ${esc(f.name)}"><img src="${esc(thumbSrc)}"${loadedCls} alt=""></button>`
    : isImage ? `<span class="orch-file-pic is-blank" aria-hidden="true"></span>`
    : `<span class="orch-file-ic">${ic(FILE_ICON(f.name), 18)}</span>`;
  const remove = `<button type="button" class="icon-btn tiny" data-act="orch-remove" data-file="${f.id}" aria-label="Remove ${esc(f.name)}">${ic('x', 14)}</button>`;
  const edit = can('canvas') && (f.source || ((picture || isImage) && DRAWABLE.test(f.type || ''))) ? `<button type="button" class="cmp-file-edit" data-act="cmp-edit-draw" data-file="${f.id}" aria-label="Draw on ${esc(f.name)}">${ic('pen', 13)}Click to draw on it</button>` : '';
  return `<div class="orch-file">${thumb}<div class="orch-file-text" title="${esc(f.name)}"><strong>${esc(f.label || f.name)}</strong>${edit || `<span>${fmtSize(f.size || 0)}</span>`}</div>${remove}</div>`;
}
const orchChallengerHTML = () => (typeof challengerChipHTML === 'function' ? challengerChipHTML(ORCH.draft) : '') + (typeof skillChipHTML === 'function' ? skillChipHTML(ORCH.draft) : '') + (typeof workflowChipHTML === 'function' ? workflowChipHTML(ORCH.draft, $('.orch-box.composer'), { showAuto:true }) : '');
const orchFilesHTML = () => orchChallengerHTML() + ORCH.draft.files.map(orchBoxFile).join('');
// Only the chips are drawn again, so a file added while you type never moves the cursor.
function releaseOrchPreview(file) {
  if (!file?.url?.startsWith('blob:')) return;
  const box = $('#lightbox');
  if (box && !box.hidden && (box.querySelector('img')?.getAttribute('src') === file.url || (typeof LB !== 'undefined' && LB.list.some(item => item.url === file.url)))) {
    const released = () => URL.revokeObjectURL?.(file.url);
    box.addEventListener('penecho-lightbox-closed', released, { once:true });
  } else URL.revokeObjectURL?.(file.url);
}
function orchPaintFiles() {
  const row = $('#orchFiles'); if (!row) return;
  if (typeof workflowsHere === 'function' && workflowsHere() && typeof WF !== 'undefined' && !WF.loaded && !WF.promise && typeof loadWorkflows === 'function') {
    void loadWorkflows().then(orchPaintFiles);
  }
  const html = orchFilesHTML();
  if (row.dataset.h !== html) row.innerHTML = row.dataset.h = html;
  if (typeof syncAttachmentImages === 'function') syncAttachmentImages(row);
  row.hidden = !html;
}
function orchAddFiles(list) {
  return addFiles(orchBoxKey(), list);
}
function orchAgentRunnerName(preset) {
  const agents = typeof S !== 'undefined' && Array.isArray(S?.agents) ? S.agents : [];
  const runner = agents.find(a => a && a.id === preset.agent);
  const raw = String((runner && runner.name) || preset.pickerName || preset.name || preset.id || '').trim();
  const cut = raw.indexOf(' · ');
  return cut > 0 ? raw.slice(0, cut).trim() : raw;
}
// "claude-opus-5-5" is opus 5.5; everything else keeps the name its provider gave it, minus any provider prefix.
function orchAgentModelName(preset) {
  const raw = String(preset.effectiveModel || preset.model || '').trim();
  if (!raw) return '';
  const short = raw.split('/').pop().trim();
  const claude = short.match(/^claude-(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d+))?(?:-\d{8})?(?:\[[^\]]*\])?$/i);
  return claude ? `${claude[1].toLowerCase()} ${claude[2]}${claude[3] ? `.${claude[3]}` : ''}` : short;
}
const orchAgentEffort = preset => String(preset.effectiveEffort || preset.effort || '').trim();
// Agent · model · effort. No provider prefix, no word "effort", and never the alias and its concrete model together.
function orchAgentParts(preset) {
  if (preset.id === ORCH_AUTO.id) return [preset.name || 'PenEcho Auto'];
  return [orchAgentRunnerName(preset), orchAgentModelName(preset), orchAgentEffort(preset)].filter(Boolean);
}
function orchAgentDetails(preset) {
  return preset.id === ORCH_AUTO.id ? 'Model and effort chosen automatically' : orchAgentParts(preset).slice(1).join(' · ');
}
function orchAgentLabel(preset) {
  return orchAgentParts(preset).join(' · ');
}
function orchAgentAccess(preset) {
  return preset.pickerName && (preset.access === 'full' && preset.agent !== 'dsh' && preset.agent !== 'codex' ? 'full access' : preset.access === 'folders' && preset.agent === 'dsh' ? 'project folders' : preset.access === 'reviewed' && preset.agent === 'codex' ? 'reviewed' : '');
}
// The full words stay in the tooltip, out of the short label.
function orchAgentTitle(preset) {
  return preset.id === ORCH_AUTO.id
    ? `${orchAgentLabel(preset)} · ${orchAgentDetails(preset)}`
    : [orchAgentLabel(preset), orchAgentAccess(preset)].filter(Boolean).join(' · ');
}
// Whole parts leave the label from its end (effort, then model); a name is never cut inside a word with an ellipsis.
function orchFitAgent(root = document) {
  if (!root) return;
  const names = [...(root.matches?.('.orch-agent-name') ? [root] : []), ...(root.querySelectorAll?.('.orch-agent-name') || [])];
  for (const el of names) {
    let parts = null;
    try { parts = JSON.parse(el.dataset.parts || ''); } catch { /* An older label has no parts. */ }
    if (!Array.isArray(parts) || !parts.length || !el.getClientRects?.().length || typeof document.createRange !== 'function') continue;
    const range = document.createRange(), fits = text => {
      el.textContent = text;
      range.selectNodeContents(el);
      return range.getBoundingClientRect().width <= el.getBoundingClientRect().width + .5;
    };
    let shown = parts.length;
    while (shown > 1 && !fits(parts.slice(0, shown).join(' · '))) shown--;
    if (shown === 1) {
      // In the New Line picker, several model presets may share the same runner name.
      if (el.dataset.model && el.closest('#qsRoot')) el.textContent = el.dataset.model;
      else if (!fits(parts[0])) el.textContent = '';
    }
  }
}
function orchAgentInnerHTML(chosen, label = orchAgentLabel(chosen)) {
  return `${chosen.id === ORCH_AUTO.id ? `<span class="orch-auto-av" aria-hidden="true">${ic('spark', 13)}</span>` : av(chosen.agent, 22)}<span class="orch-agent-name" data-model="${esc(orchAgentModelName(chosen))}" data-parts="${esc(JSON.stringify(orchAgentParts(chosen)))}">${esc(label)}</span>${ic('down', 14)}`;
}
// The Start button takes the New Line page's ready state: calm until there is something to start.
function orchPaintSubmit(form) {
  const split = form && $('.qs-send-split', form);
  if (!split) return;
  const c = comp(form.dataset.comp);
  split.classList.toggle('is-ready', Boolean(c.text.trim() || c.files.length));
}
function orchPaintAgent(picker = $('#orchAgent')) {
  const newLine = Boolean(picker?.closest('#qsRoot'));
  const chosen = orchChosen({ newLine });
  if (!chosen) return false;
  if (!newLine && chosen.id === ORCH_AUTO.id) {
    if (!picker) return true;
    const form = picker.closest?.('.composer'), bar = form && $('.cmp-bar', form);
    picker.remove();
    const box = $('#orchBox'); if (box) delete box.dataset.h;
    if (bar) { delete bar.dataset.fit; if (typeof fitBar === 'function') fitBar(form); }
    return true;
  }
  if (!picker) return false;
  const label = orchAgentLabel(chosen);
  picker.dataset.orchPreset = chosen.id;
  picker.setAttribute('aria-label', `Agent that orchestrates: ${label}`);
  picker.setAttribute('title', orchAgentTitle(chosen));
  picker.innerHTML = orchAgentInnerHTML(chosen, label);
  const box = $('#orchBox'); if (box) delete box.dataset.h;
  const form = picker.closest?.('.composer'), bar = form && $('.cmp-bar', form);
  if (bar) { delete bar.dataset.fit; if (typeof fitBar === 'function') fitBar(form); }
  orchFitAgent(picker);
  return true;
}
function orchRefreshBox() {
  const box = $('#orchBox'); if (!box) return;
  const hadGoal = Boolean($('#orchGoal', box));
  if (hadGoal && orchPresets().length && orchPaintAgent()) return;
  const active = document.activeElement;
  const idle = !active || active === document.body || active === document.documentElement || active === $('#view') || box.contains(active);
  orchPaint('orchBox', orchBoxHTML(), true);
  if (!hadGoal && idle && !S.underSettings && !S.shelfPage && !S.newPage &&
    !$('#sysModal') && !$('dialog[open]') && !$('#menu') && $('#switcher')?.hidden !== false && $('#lightbox')?.hidden !== false) {
    $('#orchGoal', box)?.focus({ preventScroll:true });
  }
}
// Choosing an agent puts the caret back where the words are, ready for the next keystroke.
// The picker can sit in the Orchestrator box or in a host composer such as Quick Start, so follow its form to that form's input.
function orchFocusComposer(anchor) {
  const form = anchor?.closest?.('.composer');
  const input = (form?.isConnected && $('.cmp-input', form)) || $('#qsRoot .qs-input') || $('#orchGoal');
  if (!input) { $('#orchAgent')?.focus({ preventScroll:true }); return; }
  if (typeof focusComposerInput === 'function') focusComposerInput(input, { preventScroll:true });
  else input.focus({ preventScroll:true });
}
function orchAgentMenu(anchor) {
  if (anchor.getAttribute('aria-expanded') === 'true') { closeMenu(); return; }
  const newLine = Boolean(anchor.closest('#qsRoot'));
  const chosen = orchChosen({ newLine });
  const presets = orchPresets().sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity:'base', numeric:true }) || left.name.localeCompare(right.name));
  if (orchCanAuto()) presets.unshift(ORCH_AUTO);
  const items = presets.map(preset => {
    const checked = preset.id === chosen?.id, auto = preset.id === ORCH_AUTO.id;
    const title = orchAgentTitle(preset), details = orchAgentDetails(preset);
    return { label:auto ? (preset.name || 'PenEcho Auto') : orchAgentRunnerName(preset), ...(details ? { note:details } : {}), checked, on:checked, ...(title ? { title } : {}), ...(auto ? { icon:'spark' } : { av:preset.agent }), fn:() => {
      if (newLine) orchNewLineModel = preset.id;
      try { localStorage.setItem(newLine ? ORCH_NEW_LINE_MODEL : ORCH_AGENT, preset.id); } catch { /* Only a convenience. */ }
      if (!orchPaintAgent(anchor)) orchPaint('orchBox', orchBoxHTML(), true);
      orchFocusComposer(anchor);
    } };
  });
  if (!HOSTED) items.push({ sep:true }, { label:'Manage agents…', icon:'gear', fn:() => ACT['open-agents']() });
  openMenu(anchor, items, { align:'right', className:'run-menu' });
  if (typeof runMenuQuotas === 'function') {
    runMenuQuotas($('#menu'), presets.map(p => ({ isAuto:p.id === ORCH_AUTO.id, agent:p.agent || '', model:p.model || '', effectiveModel:p.effectiveModel || '', isPenecho:p.agent === 'penecho' })), { startIndex:0, headLabel:'Agent' });
  }
}
function orchSubmit(saveForLater = false) {
  return orchStart(undefined, !HOSTED && Boolean(saveForLater));
}
ACT['orch-submit-pick'] = el => {
  if (el.getAttribute('aria-expanded') === 'true') { closeMenu(); return; }
  const modKey = typeof MOD_ENTER !== 'undefined' ? MOD_ENTER : (typeof MAC_KEYS !== 'undefined' && MAC_KEYS ? '⌘↵' : 'Ctrl ↵');
  openMenu(el, [
    { label:'Start', icon:'play', key:'↵', fn:() => orchSubmit(false) },
    { label:'Add for later', icon:'plus', key:modKey, fn:() => orchSubmit(true) },
  ], { align:'right' });
};
function orchBoxHTML(p = typeof project === 'function' ? project() : null) {
  const all = orchPresets(), chosen = orchChosen();
  if (!all.length) return `<div class="orch-box orch-none"><p>${HOSTED ? 'The orchestrator runs on your computer. Open PenEcho there to start a job from here.' : 'To choose an orchestrator, turn on “Show in agent pickers” for a preset that can run here.'}</p>${HOSTED ? '' : '<button type="button" class="btn sm" data-act="open-agents">Manage agents</button>'}</div>`;
  const label = orchAgentLabel(chosen);
  const key = orchBoxKey();
  const ready = Boolean(ORCH.draft.text.trim() || ORCH.draft.files.length);
  const laterTitle = `Start (Enter) or Add for later (${typeof MAC_KEYS !== 'undefined' && MAC_KEYS ? 'Command' : 'Ctrl'}+Enter)`;
  const browserSlot = `<span class="orch-browser-slot" id="orchBrowserSlot">${typeof orchestratorBrowserHeadHTML === 'function' ? orchestratorBrowserHeadHTML(p) : ''}</span>`;
  return `<form class="orch-box composer" data-comp="${key}" data-on="orchestrator" data-preview="1" autocomplete="off">
    <div class="cmp-make" id="make-${key}" hidden></div>
    <div class="orch-files" id="orchFiles" ${ORCH.draft.files.length || orchChallengerHTML() ? '' : 'hidden'}>${orchFilesHTML()}</div>
    <textarea class="cmp-input" id="orchGoal" rows="1" placeholder="What should get done or discussed?" aria-label="Job or question for the orchestrator">${esc(ORCH.draft.text)}</textarea>
    <div class="cmp-gives" id="gives-${key}" hidden></div>
    <input type="file" id="orchFilePick" class="orch-pick" multiple hidden aria-label="Add images or files">
    <div class="cmp-bar orch-bar">
      <span class="orch-gear-slot" id="orchGearSlot">${orchGearHTML()}</span>
      <button type="button" class="icon-btn cmp-plus" data-act="orch-attach" aria-haspopup="menu" aria-expanded="false" aria-label="Add" title="Add">${ic('plus', 19)}</button>
      ${browserSlot}
      <div class="cmp-chips" id="chips-${key}" role="group" aria-label="What to make"></div>
      <div class="cmp-path"></div>
      ${chosen.id === ORCH_AUTO.id ? '' : `<button type="button" id="orchAgent" class="orch-picker" data-act="orch-agent" data-orch-preset="${esc(chosen.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="Agent that orchestrates: ${esc(label)}" title="${esc(label)}">${orchAgentInnerHTML(chosen, label)}</button>`}
      <span class="orch-submit"><span class="send-split qs-send-split is-icon-only${ready ? ' is-ready' : ''}"><button type="button" class="send-btn qs-split-main orch-go" data-act="orch-start" aria-label="Start" aria-keyshortcuts="Enter" title="Start (Enter)">${ic('send', 15)}</button>${HOSTED ? '' : `<button type="button" class="send-pick qs-split-pick orch-submit-pick" data-act="orch-submit-pick" aria-haspopup="menu" aria-expanded="false" aria-label="Start or add for later" title="${laterTitle}">${ic('down', 12.5)}</button>`}</span></span>
    </div>
    <div class="slash-menu" id="slash-${key}" hidden role="listbox" aria-label="Quick starts"></div>
  </form>`;
}
