// The box an Ask is written in.
// One composer everywhere, at the bottom of the page. It grows to ten lines and takes images and files.
const comp = key => (S.comp[key] ||= { text: '', files: [], refers: [], flags: {}, cmd: null });
// File names and Topic names become element ids here, so only safe characters go in.
const boxKey = name => String(name).replace(/[^A-Za-z0-9_-]/g, ch => `_${ch.codePointAt(0).toString(36)}`);
// send: buttons that take the send button's place, for a box that does more than one thing (the Docs page's Add note and Ask an agent).
function composerHTML(name, { placeholder = 'Ask for anything', preview = false, on = 'home', marks = 0, topic = '', send = '' } = {}) {
  const key = boxKey(name), c = comp(key);
  const sharedNote = typeof HOSTED !== 'undefined' && HOSTED?.shared;
  if (sharedNote) placeholder = topic ? 'Add a note to this task' : 'Start a task with a note';
  c.project = S.cur;
  // What this box goes back to after each message.
  c.defaults = topic ? { topic } : {};
  // A line's own box adds to that line. The home's box starts a new one.
  if (topic) c.flags.topic = topic; else delete c.flags.topic;
  return `<form class="composer" data-comp="${key}" data-on="${on}" data-preview="${preview ? 1 : 0}" ${sharedNote ? 'data-shared-note="1" data-note-first="1"' : ''} autocomplete="off">
    ${preview ? `<div class="cmp-make" id="make-${key}" hidden></div>` : ''}
    <div class="cmp-files" id="files-${key}" hidden></div>
    <textarea class="cmp-input" id="cmp-${key}" rows="1" aria-label="${esc(placeholder)}" placeholder="${esc(placeholder)}">${esc(c.text)}</textarea>
    ${preview ? `<div class="cmp-gives" id="gives-${key}" hidden></div>` : ''}
    ${!sharedNote && preview && on === 'step' ? `<div class="qs-auto-strip lb-auto-strip" id="lbauto-${key}" hidden role="region" aria-label="Task options"></div>` : ''}
    <div class="cmp-bar">
      ${sharedNote ? hostedGuestBar() : `
      <button type="button" class="icon-btn cmp-plus" data-act="cmp-plus" aria-haspopup="menu" aria-label="Add" title="Add">${ic('plus', 19)}</button>
      ${(on === 'step' || on === 'newline') && preview && (typeof can !== 'function' || can('canvas')) ? `<button type="button" class="cmp-canvas-btn" data-act="${on === 'step' ? 'line-draw' : 'draw-line'}" title="Add a new drawing canvas">${ic('scribble', 14)}<span>Canvas</span></button>` : ''}
      ${on === 'step' && preview && lineCanOrchestrate(topic) ? lineOrchChip(c) : ''}
      ${!sharedNote && preview && on === 'step' ? `<div class="qs-auto-inline lb-auto-inline" id="lbinline-${key}" hidden role="region" aria-label="Task options"></div>` : ''}
      ${preview ? `<div class="cmp-chips" id="chips-${key}" role="group" aria-label="What to make"></div>` : ''}
      <div class="cmp-path" id="path-${key}"></div>
      ${preview ? `<div class="cmp-end"><div class="cmp-branch" id="branch-${key}"></div><div class="cmp-send" id="send-${key}"></div></div>` : send || `<button type="submit" class="send-btn" aria-label="Send" title="Send (Enter)">${ic('send', 18)}</button>`}
      `}
    </div>
    <div class="slash-menu" id="slash-${key}" hidden role="listbox" aria-label="Quick starts"></div>
  </form>`;
}
function syncComposer(form, { quiet = false, suggestDelay = false } = {}) {
  if (!form) return;
  const key = form.dataset.comp, c = comp(key), ta = $('.cmp-input', form);
  const scroll = form.closest?.('#lpScroll'), scrollTop = scroll?.scrollTop;
  ta.readOnly = Boolean(c.sending);
  ta.style.height = 'auto';
  const cs = getComputedStyle(ta), lh = parseFloat(cs.lineHeight) || 22, pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom), max = lh * 10 + pad;
  // A placeholder never makes the box taller. Ten lines of text is the most it grows.
  ta.style.height = (ta.value ? Math.min(ta.scrollHeight + 1, max) : lh + pad) + 'px';
  ta.style.overflowY = ta.value && ta.scrollHeight > max ? 'auto' : 'hidden';
  if (scroll && scroll.scrollTop !== scrollTop) scroll.scrollTop = scrollTop;
  if (form.dataset.on === 'orchestrator') { orchPaintFiles(); if (typeof orchPaintSubmit === 'function') orchPaintSubmit(form); renderMake(form, c); return; }
  const files = $(`#files-${key}`, form);
  const extra = form.dataset.on === 'markup' ? unsentMarks() : 0;
  const refers = c.refers || [];
  const stripOwnsHelpers = (form.dataset.on === 'quick-start' && Boolean($('#qsAutoStrip', form))) || (form.dataset.on === 'step' && lineBoxOk(form));
  if (!stripOwnsHelpers && form.dataset.sharedNote !== '1' && form.dataset.on !== 'markup' && typeof workflowsHere === 'function' && workflowsHere() && typeof WF !== 'undefined' && !WF.loaded && !WF.promise && typeof loadWorkflows === 'function') {
    void loadWorkflows();
  }
  const challenger = form.dataset.sharedNote === '1' || form.dataset.on === 'markup' || stripOwnsHelpers ? '' : (typeof challengerChipHTML === 'function' ? challengerChipHTML(c) : '') + (typeof skillChipHTML === 'function' ? skillChipHTML(c) : '') + (typeof workflowChipHTML === 'function' ? workflowChipHTML(c, form) : '');
  files.hidden = !c.files.length && !extra && !refers.length && !challenger;
  const html = challenger + refers.map(referChip).join('') + (extra ? `<div class="cmp-marks">${ic('pen', 15)}${extra} new ${extra === 1 ? 'mark' : 'marks'}</div>` : '') + c.files.map(f => boxFile(form, f)).join('');
  if (files.dataset) { if (files.dataset.h !== html) files.innerHTML = files.dataset.h = html; } else files.innerHTML = html;
  syncAttachmentImages(files);
  if (form.dataset.on === 'quick-start') {
    if (typeof renderMake === 'function') renderMake(form, c);
    if (!quiet && typeof refreshQuickStart === 'function') refreshQuickStart();
    else if (typeof qsPaintAutoStrip === 'function') qsPaintAutoStrip();
    return;
  }
  if (form.dataset.sharedNote === '1') return;
  if (form.dataset.preview === '1') renderPathPreview(form, c);
  if (typeof renderMake === 'function') renderMake(form, c);   // What to make (make.js)
  if (form.dataset.on === 'step') lineBoxRefresh(form);
}
// Something earlier on the line, quoted: in the box until it is sent, then above the Ask's words.
const quoteInner = (label, words) => `${ic('refer', 14)}<strong>${esc(label)}</strong>${words ? `<span>${esc(words)}</span>` : ''}`;
const scheduleRefWords = words => String(words || '').split(' · ').filter(Boolean).map(part => `<span>${esc(part)}</span>`).join('<span class="cmp-ref-dot" aria-hidden="true">·</span>');
const referChip = r => r.schedule
  ? `<div class="cmp-refer cmp-refer-sch"><span class="lp-quote" title="${esc([r.label, r.words].filter(Boolean).join(' · '))}">${ic('schedule', 14)}<strong>${esc(r.label)}</strong>${scheduleRefWords(r.words)}</span><button type="button" class="icon-btn tiny" data-act="cmp-unrefer" data-sch="${esc(r.schedule)}" aria-label="Stop referring to ${esc(r.label)}" title="Remove">${ic('x', 14)}</button></div>`
  : `<div class="cmp-refer"><button type="button" class="lp-quote" data-act="line-stop" data-line="${esc(r.line)}" data-step="${esc(r.step)}" title="Go to ${esc(r.label)}">${quoteInner(r.label, r.words)}</button><button type="button" class="icon-btn tiny" data-act="cmp-unrefer" data-step="${esc(r.step)}" aria-label="Stop referring to ${esc(r.label)}" title="Remove">${ic('x', 14)}</button></div>`;
// An Ask not sent yet going back to a box: its words after anything already typed there, its attachments, and what it refers to.
const IMAGE_TYPE = { png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', webp:'image/webp', gif:'image/gif', bmp:'image/bmp', svg:'image/svg+xml' };
function askIntoBox(p, key, l, s, { text, files }) {
  const c = comp(key);
  c.text = [c.text.trim(), text === 'See the picture.' ? '' : text].filter(Boolean).join('\n\n');
  delete c.caret;
  const pid = p?.id || '';
  for (const f of files) {
    if (c.files.some(x => x.path === f.path && (!pid || !(x.projectId || c.project) || (x.projectId || c.project) === pid))) continue;
    const type = f.image ? IMAGE_TYPE[f.path.split('.').pop().toLowerCase()] || 'image/png' : '', source = f.image ? canvasByPath(p, f.path)?.source : '';
    const rawUrl = assetUrl(p, f.path), url = (typeof sentImagePreviewUrl === 'function' && sentImagePreviewUrl(p, f.path, rawUrl)) || rawUrl;
    c.files.push({ id:uid('a'), name:f.name, type, size:fileEntry(p, f.path)?.size || 0, path:f.path, url, ...(pid ? { projectId:pid } : {}), ...(source ? { source } : {}) });
  }
  c.refers ||= [];
  for (const r of s.refers || []) if (r.step && !c.refers.some(x => x.step === r.step)) c.refers.push({ line:l.id, step:r.step, label:r.label, words:r.words });
  if (s?.make && !c.flags.make) c.flags.make = s.make;
  if (s?.challengers?.length && !s.challenge && !c.flags.challengers && typeof CHL !== 'undefined') c.flags.challengers = s.challengers.map(name => ({ id:(CHL.list || []).find(x => x.name === name)?.id || name, name }));
  if (s?.skills?.length && !s.challenge && !c.flags.skills && typeof SKL !== 'undefined') c.flags.skills = s.skills.map(name => ({ id:(SKL.list || []).find(x => x.name === name)?.id || name, name }));
  const inCanvasSidebar = typeof EMBED !== 'undefined' && Boolean(EMBED && !EMBED.rail);
  const wfAllowed = !inCanvasSidebar || typeof workflowsPickable !== 'function' || workflowsPickable(null, c);
  if (s?.workflowPick === 'none') {
    if (!c.flags.topic && typeof c.flags.workflows !== 'boolean') c.flags.workflows = false;
  } else if (s?.workflowPick && !c.flags.workflow && wfAllowed) {
    c.flags.workflow = s.workflowPick;
  }
  if (!c.flags.topic && typeof c.flags.workflows !== 'boolean' && l?.workflows != null) {
    c.flags.workflows = l.workflows === true || l.workflows === 'on';
  }
}
function saveComposerCaret(ta, c) {
  if (!ta || !c || typeof ta.selectionStart !== 'number' || typeof ta.selectionEnd !== 'number') return;
  if (ta.value !== c.text) return;
  if (!ta.value) { delete c.caret; return; }
  c.caret = { start:ta.selectionStart, end:ta.selectionEnd, dir:ta.selectionDirection || 'none', top:ta.scrollTop || 0 };
}
function saveComposerCarets(root = document) {
  for (const form of $$('.composer', root)) {
    const key = form.dataset?.comp, ta = $('.cmp-input', form);
    if (!key || !ta || !S.comp[key]) continue;
    if (document.activeElement === ta || ta.dataset?.caretReady === '1') saveComposerCaret(ta, S.comp[key]);
  }
}
function focusComposerInput(ta, { preventScroll = false, fallbackEnd = true } = {}) {
  if (!ta) return;
  const form = ta.closest?.('.composer'), key = form?.dataset?.comp, c = key ? comp(key) : null;
  if (c && document.activeElement === ta && ta.dataset?.caretReady === '1') {
    saveComposerCaret(ta, c);
    return;
  }
  const saved = c?.caret && typeof c.caret.start === 'number' && typeof c.caret.end === 'number' ? { ...c.caret } : null;
  ta.focus(preventScroll ? { preventScroll:true } : undefined);
  const len = ta.value.length;
  if (len > 0) {
    if (saved) {
      const start = Math.max(0, Math.min(len, saved.start));
      const end = Math.max(0, Math.min(len, saved.end));
      try { ta.setSelectionRange?.(start, end, saved.dir || 'none'); } catch {}
      if (typeof saved.top === 'number') ta.scrollTop = saved.top;
    } else if (fallbackEnd) {
      try { ta.setSelectionRange?.(len, len); } catch {}
      ta.scrollTop = ta.scrollHeight;
    }
  }
  if (ta.dataset) ta.dataset.caretReady = '1';
  if (c) saveComposerCaret(ta, c);
}
function focusBox(form) {
  const input = form && $('.cmp-input', form); if (!input) return;
  const c = comp(form.dataset.comp);
  input.value = c.text;
  syncComposer(form);
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
  input.scrollTop = input.scrollHeight;
  if (input.dataset) input.dataset.caretReady = '1';
  saveComposerCaret(input, c);
}
// A picture in the box opens its preview on click; "Click to draw on it" opens the Canvas. The Canvas cannot open every kind of image, such as an SVG.
const DRAWABLE = /^image\/(png|jpe?g|webp|gif|bmp)$/i;
const PRELOADED_THUMB_URLS = new Set();
const PRELOADED_THUMB_URL_MAX = 64;
function markThumbUrlLoaded(url) {
  const src = String(url || '');
  if (!src || src.startsWith('blob:') || src.startsWith('data:')) return;
  PRELOADED_THUMB_URLS.delete(src);
  PRELOADED_THUMB_URLS.add(src);
  while (PRELOADED_THUMB_URLS.size > PRELOADED_THUMB_URL_MAX) {
    PRELOADED_THUMB_URLS.delete(PRELOADED_THUMB_URLS.values().next().value);
  }
}
function syncAttachmentImages(root) {
  if (!root?.querySelectorAll) return;
  for (const img of root.querySelectorAll('.cmp-file-pic img, .orch-file-pic img')) {
    const src = String(img.getAttribute('src') || '');
    if ((img.complete && img.naturalWidth > 0) || src.startsWith('blob:')) {
      img.classList.add('is-loaded');
      if (src) markThumbUrlLoaded(src);
    }
  }
}
function isPendingDrawingFile(compKey, f) {
  if (f?.previewBlobUrl || (f?.optimisticDrawing && !f?.savingSource)) return false;
  const d = pendingDrawing();
  return Boolean(d && d.comp === compKey && ((d.file && f.id === d.file) || (d.source && f.source === d.source)));
}
function boxThumbUrl(f) {
  const raw = String(f?.thumbUrl || f?.url || '');
  if (!raw) return '';
  if (/^(blob:|data:)/i.test(raw)) return raw;
  if (/^image\/svg\+xml$/i.test(f?.type || '') || /\.svg$/i.test(f?.path || f?.name || '') || /[?&]path=[^&]*\.svg(?:&|$)/i.test(raw)) return raw;
  if (/\/api\/lines\/projects\/[^/?#]+\/file\?/i.test(raw) && !/[?&]w=\d+/i.test(raw)) return `${raw}&w=320`;
  return raw;
}
const drawableBoxFile = (form, f) => form.dataset.sharedNote !== '1' && form.dataset.preview === '1' && (f.source || DRAWABLE.test(f.type || ''));
function boxFile(form, f) {
  const isImage = Boolean(f.type?.startsWith('image/')), awaiting = isImage && isPendingDrawingFile(form.dataset.comp, f);
  const thumbSrc = boxThumbUrl(f);
  const picture = Boolean(thumbSrc && isImage && !awaiting), drawable = drawableBoxFile(form, f);
  const loadedCls = thumbSrc.startsWith('blob:') || PRELOADED_THUMB_URLS.has(thumbSrc) ? ' class="is-loaded"' : '';
  const thumb = picture ? `<button type="button" class="cmp-file-pic" data-act="cmp-preview" data-file="${f.id}" aria-label="Preview ${esc(f.name)}" title="Preview ${esc(f.name)}"><img src="${esc(thumbSrc)}"${loadedCls} alt=""></button>`
    : isImage ? `<span class="cmp-file-pic is-blank" aria-hidden="true"></span>`
    : `<span class="cmp-file-ic">${ic(FILE_ICON(f.name), 18)}</span>`;
  const sub = drawable ? `<button type="button" class="cmp-file-edit" data-act="cmp-edit-draw" data-file="${f.id}" title="Draw on it">${ic('pen', 12)}<span>Click to draw on it</span></button>` : `<span>${f.label ? esc(f.name) : fmtSize(f.size || 0)}</span>`;
  const remove = `<button type="button" class="icon-btn tiny" data-act="cmp-remove" data-file="${f.id}" aria-label="Remove ${esc(f.name)}">${ic('x', 14)}</button>`;
  return `<div class="cmp-file${drawable ? ` can-draw${f.source ? ' is-drawing' : ''}` : ''}">${thumb}<div class="cmp-file-text" title="${esc(f.name)}"><strong>${esc(f.label || f.name)}</strong>${sub}</div>${remove}</div>`;
}
// Only what would surprise you is said here. Everything else simply starts.
function renderPathPreview(form, c) {
  // Home also refreshes this preview when branches change. A shared note has a fixed destination.
  if (form.dataset.sharedNote === '1') return;
  const key = form.dataset.comp, host = $(`#path-${key}`, form), here = form.dataset.on === 'step', p = project(); if (!p) return;
  const raw = c.text.trim(), slashWf = form.dataset.on !== 'markup' && form.dataset.on !== 'docs' ? composerSlashWorkflow(raw) : { matched:false, workflow:'', text:raw };
  const plan = detectPath(slashWf.matched ? slashWf.text : raw, slashWf.matched ? { ...c, flags:{ ...c.flags, workflow:slashWf.workflow, workflows:true } } : c, p);
  const say = plan.kind === 'canvas' ? 'Opens the Canvas' : plan.kind === 'note' ? (plan.stay ? 'Adds a note' : 'Adds a Topic to the docs folder') : '';
  const hint = say ? `<span class="pv-note" title="${say}">${ic(plan.kind === 'canvas' ? 'canvas' : 'note', 15)}<span>${say}</span></span>` : '';
  // The placeholder already says where it goes: on this line, or a new line. The home's box says only which branch a new line goes on.
  const fresh = plan.kind === 'line' && !here, target = fresh ? boxTarget(c, p) : null;
  const next = hint;
  if (host.dataset.sig !== next) { host.dataset.sig = next; host.innerHTML = next; }
  const chip = $(`#branch-${key}`, form), picker = target ? branchPicker(p, target) : '';
  if (chip && chip.dataset.sig !== picker) { chip.dataset.sig = picker; chip.innerHTML = picker; }
  const label = plan.kind === 'line' ? (here ? 'Send to an agent, on this task' : 'Send to an agent, on a new task') : 'Send', send = $(`#send-${key}`, form);
  // One button. It says Send to AI and Enter does that, on every page. Its arrow offers Save as note, for this one message.
  const noting = plan.kind === 'line' && form.dataset.on !== 'markup', asNote = noting && (c.flags.prefer === 'note' || Boolean(S.noteOnly));
  const says = asNote ? 'Save as note' : 'Send to AI', why = asNote ? 'Save as note: your words on the task, read by no agent' : label;
  const btnCls = asNote ? 'is-note' : '';
  const orch = here && Boolean(c.flags.orch);
  const orchChip = $('[data-act="cmp-orch"]', form);
  if (orchChip) {
    orchChip.classList.toggle('is-on', orch);
    orchChip.setAttribute('aria-pressed', String(orch));
  }
  form.dataset.noteFirst = asNote && !orch ? '1' : '';
  delete form.dataset.steerMode;
  // A Line's own box has the New Line page's button: ↑ and ▾, dark once there is something to send.
  const button = c.sending ? `<button type="submit" class="send-btn has-word" disabled aria-busy="true"><span>Sending…</span></button>`
    : orch ? lineOrchSendHTML(c)
    : (here || (typeof EMBED !== 'undefined' && EMBED && !EMBED.rail)) && noting ? lineSendHTML(c, asNote, here)
    : noting ? `<span class="send-split"><button type="submit" class="send-btn has-word ${btnCls}" aria-label="${esc(why)}" title="${esc(why)} (Enter)"><span>${says}</span><kbd class="cmp-key"><b>↵</b></kbd>${ic(asNote ? 'note' : 'send', 17)}</button><button type="button" class="send-pick ${btnCls}" data-act="cmp-send-pick" aria-haspopup="menu" aria-label="Send to AI, or save as a note" title="Send to AI, or save as a note">${ic('down', 14)}</button></span>`
    : `<button type="submit" class="send-btn" aria-label="${label}" title="${label} (Enter)">${ic('send', 18)}</button>`;
  if (send && send.dataset.sig !== button) { send.dataset.sig = button; send.innerHTML = button; if (orch && typeof orchFitAgent === 'function') requestAnimationFrame(() => orchFitAgent(send)); }
}
const boxReady = c => Boolean(c.text.trim() || c.files.length);
function lineSendHTML(c, asNote, here = true) {
  const label = asNote ? 'Save as note: your words on the task, read by no agent' : here ? 'Send to an agent, on this task' : 'Send to an agent, on a new task';
  const main = asNote ? `${ic('note', 13.5)}<span>Save as note</span><kbd class="qs-split-key" aria-hidden="true">↵</kbd>` : ic('send', 15);
  return `<span class="send-split qs-send-split ${asNote ? 'is-note' : 'is-icon-only'}${boxReady(c) ? ' is-ready' : ''}"><button type="submit" class="send-btn qs-split-main${asNote ? ' has-word is-note' : ''}" aria-label="${esc(label)}" title="${esc(label)} (Enter)">${main}</button><button type="button" class="send-pick qs-split-pick${asNote ? ' is-note' : ''}" data-act="cmp-send-pick" aria-haspopup="menu" aria-label="Send to AI, or save as a note" title="Send to AI, or save as a note">${ic('down', 12.5)}</button></span>`;
}
