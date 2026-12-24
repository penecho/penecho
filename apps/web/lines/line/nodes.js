// The nodes on a Line: Works, notes, drawings, and deleting one.
function workItem(p, l, s) {
  const on = S.lineSel?.id === s.id, color = STATE_COLOR[lineState(l)] || 'var(--ink3)', words = workWords(l, s), pics = s.pictures.filter(pic => fileEntry(p, pic.path)), line = esc(l.id);
  // Show Continue and Carry on with on eligible stopped Work cards (beside Send again) as well as in the panel.
  const resume = continueButton(l, s);
  const carry = carryWork(l) === s ? (resume ? carryButton(l, s).replace(' primary', '') : carryButton(l, s)) : '';
  // Send again sits under any Work that failed, beside Carry on with when that is here too.
  const resend = resendWork(l) === s ? resendButton(l, s) : '';
  const queued = isQueued(l, s), running = l.stations.find(x => isWork(x) && x.state === 'active');
  const queuedActs = queued ? `<div class="lp-go">${startQueuedButton(l, s)}${unqueueButton(l, s, running)}</div>` : '';
  const ask = workAsking(l, s), qs = workQuestions(l, s), waitReply = workWaitingReply(l, s);
  const askingNow = Boolean(s.asked || (ask && ask.isBlocking !== false));
  const orch = typeof orchOwned === 'function' && orchOwned(l);
  const hasWaiting = Boolean(askingNow || qs.length > 0 || waitReply);
  const waitingOnYou = !orch && hasWaiting;
  const waitingOnParent = orch && hasWaiting;
  const dotState = waitingOnYou ? 'wait' : waitingOnParent ? 'active' : s.state;
  const stop = queued ? queuedActs : (!orch && askingNow && ask && !ask.answerable) ? `<div class="lp-go">${answerAct(l, 'btn sm primary', ask)}</div>` : (!orch && s.state === 'wait' && !s.finished && s.wait) ? `<div class="lp-go"><button type="button" class="btn sm primary" data-act="approve-step" data-line="${line}">${ic('check', 15)}${s.kind === 'grill' ? 'Go ahead' : 'Approve and continue'}</button></div>` : resume || carry || resend ? `<div class="lp-go">${resume}${carry}${resend}</div>` : '';
  const tools = s.state === 'active' || queued ? '' : nodeTools(l, s, [deleteTool(l, s)]);
  const mark = reviewMark(l, s);
  const headActs = tools || mark ? `<span class="lp-work-tools">${tools}${mark}</span>` : '';
  return `<article class="lp-work w-${dotState} ${resume || carry || resend ? 'can-carry' : ''} ${isReviewed(s) ? 'is-reviewed' : ''} ${on ? 'on' : ''}" id="item-${esc(s.id)}" data-step="${esc(s.id)}" data-act="line-work" data-line="${line}" tabindex="0" role="button" aria-pressed="${on}" aria-label="Open ${esc(stepLabel(s))}"${typeof fromMark === 'function' ? fromMark(l, s) : ''}>
    <header><span class="nd st-${dotState}" style="--c:${color}">${waitingOnYou ? '' : nodeIcon(s, false)}</span><strong>${esc(stepLabel(s))}</strong>${typeof challengeBadge === 'function' ? challengeBadge(s) : ''}${waitingOnYou ? `<span class="line-hint line-answer">Waiting on you</span>` : waitingOnParent ? `<span class="lps-badge is-run">Waiting on parent</span>` : ''}${s.diff ? `<span class="row-diff"><i>+${s.diff.add}</i> <u>−${s.diff.del}</u></span>` : ''}${ratingBadge(s)}${orchRatingBadge(s)}${headActs}${workStopButton(l, s)}<span class="lp-open">${ic('right', 15)}</span></header>
    ${workSubHTML(s)}
    ${pics.length ? `<div class="lp-pics lp-pics-big">${pics.map(pic => { const c = canvasByPath(p, pic.path); return bigPic(p, pic.path, pic.title || 'Picture', c ? `${pptDownloadButton(c)}<button type="button" class="btn sm line-pic-edit" data-act="open-canvas" data-canvas="${esc(c.source)}" data-doc="${esc(l.topicPath)}" title="Edit on canvas">${ic('pen', 14)}<span>Edit on canvas</span></button>` : ''); }).join('')}</div>` : ''}
    ${outputsHTML(p, l, s, canvasPages(p, s, pics))}
    ${askingNow && ask?.questions?.length ? ask.questions.map(q => `<p class="lp-sum">${inlineSay(q.text)}</p>`).join('') : words ? `<p class="lp-sum">${inlineSay(words)}</p>` : ''}
    ${wfReviewLineHTML(l, s)}
    ${stop}
    ${typeof schedulesMadeHTML === 'function' ? schedulesMadeHTML(l, s.id) : ''}
  </article>`;
}
// What a Work made besides its Canvases (work-outputs.js on the server): its pictures small, then one card for each page, document,
// deck, Claude Artifact, line or prototype in the code folder, so what it made is on the line and not only in its result.
const OUT_ICON = { page:'page', document:'doc', slides:'slides', data:'data', media:'play', artifact:'link', line:'branch' };
const outputThere = (p, o) => (o.kind === 'artifact' || o.code ? true : o.kind === 'line' ? Boolean(lineById(p, o.line)) : Boolean(fileEntry(p, o.path)));
const outputName = (p, o) => o.title || (o.kind === 'line' ? lineById(p, o.line)?.title : '') || String(o.path).split('/').pop();
// A page drawn on one of the Work's Canvases is in its list too, as the result links it, not only as a button under the picture (PE-511).
const canvasPages = (p, s, pics) => pics.map(pic => canvasPage(p, canvasByPath(p, pic.path))).filter(f => f && !(s.outputs || []).some(o => o.path === f.path)).map(f => ({ kind:'page', path:f.path }));
function outputsHTML(p, l, s, more = []) {
  const outs = [...more, ...(s.outputs || [])].filter(o => outputThere(p, o)); if (!outs.length) return '';
  const pics = outs.filter(o => o.kind === 'picture');
  const pages = outs.filter(o => o.kind === 'page' && !o.code && isStandalonePagePath(p, o.path) && fileEntry(p, o.path));
  const pagePaths = new Set(pages.map(o => o.path));
  const rest = outs.filter(o => o.kind !== 'picture' && !pagePaths.has(o.path));
  const card = o => { const name = outputName(p, o), away = o.kind === 'artifact' || o.code; return `<button type="button" class="lp-out" data-act="open-output" data-kind="${esc(o.kind)}" data-path="${esc(o.path)}"${o.line ? ` data-line="${esc(o.line)}"` : ''}${o.code ? ` data-code="1" data-topic="${esc(l.id)}" data-step="${esc(s.id)}"` : ''} title="${esc(o.code ? shortPath(o.path) : name)}"><span class="lp-out-ic">${ic(OUT_ICON[o.kind] || FILE_ICON(o.path), 17)}</span><strong>${esc(name)}</strong>${ic(away ? 'expand' : 'right', 14)}</button>`; };
  return `${pics.length ? `<div class="lp-pics lp-out-pics">${pics.map(o => `<div class="lp-pic" title="${esc(outputName(p, o))}">${picturePreview(p, o.path, outputName(p, o))}</div>`).join('')}</div>` : ''}${pages.length ? `<div class="lp-page-cards${pages.length > 1 ? ' is-grid' : ''}" role="group" aria-label="Designed pages">${pages.map(o => pagePreviewCardHTML(p, l, { path:o.path, title:outputName(p, o) })).join('')}</div>` : ''}${rest.length ? `<div class="lp-outs">${rest.map(card).join('')}</div>` : ''}`;
}
// What a job and its parts made, as a row on the Orchestrator's card (orchestrator.js orchMadeHTML): each Canvas with its page, document,
// deck, table, video, Artifact and prototype, newest first. The Line page lists none under its name: each Work shows its own.
const MADE_FIRST = 6, MADE_ICON = { drawn:'canvas', ...OUT_ICON };
function madeItems(p, made) {
  const seen = new Set(), out = [];
  for (const o of made) {
    const c = o.kind === 'drawn' ? canvasByPath(p, o.path) : null;
    if (o.kind === 'drawn' && !c || seen.has(o.path)) continue;
    const page = c ? canvasPage(p, c)?.path || '' : '';
    seen.add(o.path).add(page);
    out.push({ ...o, ...(c ? { source:c.source, slides:Boolean(c.slides), title:c.title || o.title, page } : {}) });
  }
  // A prototype is one thing: its page, found again as a link of its own, is the Canvas's.
  return out.filter(o => o.source || !out.some(x => x.page === o.path));
}
function madeChips(p, items, key) {
  const all = Boolean(S.madeAll?.[key]), shown = all ? items : items.slice(0, MADE_FIRST), left = items.length - shown.length;
  const chip = o => {
    const name = o.source ? o.title || 'Canvas' : outputName(p, o), path = o.page || o.path, kind = o.page ? 'page' : o.source ? 'canvas' : o.kind;
    return `<span class="made-item"><button type="button" class="made-open" data-act="open-made" data-kind="${esc(kind)}" data-path="${esc(path)}"${o.code ? ` data-code="1" data-topic="${esc(o.line)}" data-step="${esc(o.step)}"` : ''} title="${esc(name)}">${ic(MADE_ICON[o.page ? 'page' : o.slides ? 'slides' : o.kind] || FILE_ICON(o.path), 15)}<span>${esc(name)}</span></button>${o.source ? `<button type="button" class="made-edit" data-act="open-canvas" data-canvas="${esc(o.source)}" aria-label="Edit ${esc(name)} on canvas" title="Edit on canvas">${ic('pen', 13)}</button>` : ''}</span>`;
  };
  return `<div class="made" role="group" aria-label="Deliverables">${shown.map(chip).join('')}${left ? `<button type="button" class="made-more" data-act="made-all" data-key="${esc(key)}">+${left}</button>` : ''}</div>`;
}
ACT['made-all'] = el => {
  (S.madeAll ||= {})[el.dataset.key] = true;
  if (S.route.view === 'orchestrator' && typeof orchPaintSessions === 'function') orchPaintSessions(); else refreshLine();
};
// The folder's list of files may not be read yet where the row is shown; the viewer needs it, and only it says that a Canvas has a page.
ACT['open-made'] = async el => {
  const p = project(), { kind, path } = el.dataset, canvas = kind === 'canvas';
  if (kind !== 'artifact' && !el.dataset.code && !listsFiles(p) && (canvas || !fvItem(p, path))) await readNeeds(p, { parts:['files'] }).catch(() => { /* Opened as it can be without it. */ });
  const now = project(), page = canvas && now ? canvasPage(now, canvasByPath(now, path)) : null;
  if (page) Object.assign(el.dataset, { kind:'page', path:page.path });
  ACT['open-output'](el);
};
function outputScope(p, el) {
  const made = el.closest?.('.made');
  if (made) return { kind:'made', line:S.route.line || '', step:'', keys:fvScopeKeys(p, $$('.made-open', made)) };
  const timeline = el.closest?.('#lpTasks .lt-out-line, #lpTasks .lt-outs');
  const group = timeline || el.closest?.('.lp-outs');
  const work = el.closest?.(timeline ? '[data-step]' : '.lp-work[data-step]');
  return { kind:'outputs', line:S.route.line || '', step:work?.dataset.step || '', task:timeline && el.closest('.lt-row')?.id, keys:fvScopeKeys(p, group ? $$('[data-act="open-output"]', group) : [el]) };
}
ACT['open-output'] = async el => {
  let p = project();
  const { kind, path } = el.dataset, inFeed = el.closest?.('#lpTasks');
  if (kind === 'artifact') { window.open(path, '_blank', 'noopener'); return; }
  if (kind === 'line') { go({ view:'line', line:el.dataset.line }, { from:el }); return; }
  if (!p) return;
  // A prototype in the code folder opens in the browser of the computer running PenEcho. Anywhere else its path is what can be given.
  if (el.dataset.code) {
    const l = lineById(p, el.dataset.topic);
    if (!S.thisComputer || !l) { copyText(path, `Copied ${shortPath(path)}`); return; }
    const url = inFeed && kind === 'page' && codePagePreviewUrl(p, l, el.dataset.step, path);
    if (url) { openLightbox(p, { name:el.title || shortPath(path), url, page:true }, { from:el }); return; }
    api(topicApi(p, l, 'open-output'), { method:'POST', body:{ step:el.dataset.step, path } }).catch(error => toast(error.status === 404 && !error.code ? 'Restart PenEcho to open this from here.' : error.message));
    return;
  }
  if (!listsFiles(p)) {
    const route = S.route;
    await readNeeds(p, { parts:['files'] }).catch(() => {});
    if (project()?.id !== p.id || S.route !== route) return;
    p = project();
  }
  if (fvOpenScoped(p, path, outputScope(p, el))) return;
  if (/\.md$/i.test(path)) { ACT['preview-work-file'](el); return; }
  openLightbox(p, path, { from:el });
};
function endItem(p, l, s) {
  const line = esc(l.id), on = S.lineSel?.id === s.id;
  const readOnly = typeof HOSTED !== 'undefined' && HOSTED?.read;
  const lastEnd = [...(l.stations || [])].reverse().find(isEnd) || null;
  const isFinalEnd = !lastEnd || !(l.stations || []).includes(s) || s === lastEnd;
  const todoBtn = isFinalEnd ? todoMark(l, p) : '';
  const showReview = isFinalEnd && !readOnly && !lineWorking(l) && (s.toReview || (s.isTodo && nextToReview(l)) || canMarkReviewed(l));
  const subs = isFinalEnd && l.orchestratorRef && typeof subLinesOf === 'function' ? subLinesOf(p, l) : [];
  const treePlan = subs.length && typeof reviewTreePlan === 'function' ? reviewTreePlan(p, l) : null;
  const showTree = isFinalEnd && Boolean(treePlan && !readOnly && (treePlan.subMarkableCount > 0 || (!HOSTED && treePlan.subStoppedCount + treePlan.subWaitingCount > 0)));
  const treeSaving = Boolean(S.treeReviewSaving?.has(`${p.id}:${l.id}`));
  if (s.state === 'todo') {
    if (!isFinalEnd || l.archived || l.closed || lineWorking(l) || (!todoBtn && !showReview && !showTree)) return '';
    const wait = lineNeedsYou(l), err = !wait && lineState(l) === 'error';
    const stateCls = wait ? 'is-wait' : err ? 'is-error' : '';
    const ndState = wait ? 'wait' : err ? 'error' : 'todo';
    const label = wait ? STATE_TEXT.wait : err ? STATE_TEXT.error : 'Not finished';
    const icon = wait ? '<b aria-hidden="true">!</b>' : err ? ic('x', 12) : '';
    return `<div class="lp-end lp-end-pending ${stateCls}" id="item-${esc(s.id)}">
      <header><span class="nd st-${ndState}" style="--c:${STATE_COLOR[wait ? 'wait' : lineState(l)] || 'var(--ink3)'}">${icon}</span><strong>${esc(label)}</strong>
        <span class="lp-end-actions">${todoBtn}${showReview ? `<button type="button" class="btn sm lp-all-reviewed" data-act="all-reviewed" data-line="${line}"${S.lineMarkSaving?.has(`${p.id}:${l.id}`) ? ' disabled aria-busy="true"' : ''}>${ic('check', 14)}Mark reviewed</button>` : ''}${showTree ? `<button type="button" class="btn sm lp-tree-reviewed" data-act="review-tree-menu" data-line="${line}" aria-haspopup="dialog"${treeSaving ? ' disabled aria-busy="true"' : ''}>Mark with Subtasks…</button>` : ''}</span></header>
    </div>`;
  }
  return `<article class="lp-work lp-end w-${s.state} ${s.isTodo ? 'is-todo' : ''} ${s.toReview ? 'to-review' : ''} ${on ? 'on' : ''}" id="item-${esc(s.id)}" data-step="${esc(s.id)}" data-act="line-work" data-line="${line}" tabindex="0" role="button" aria-pressed="${on}" aria-label="Open ${esc(stepLabel(s))}">
    <header><span class="nd st-${s.state}" style="--c:${STATE_COLOR[isFinalEnd ? lineState(l) : 'landed'] || 'var(--ink3)'}">${ic(s.isTodo ? 'box' : s.toReview ? 'eye' : 'check', 12)}</span><strong>${esc(stepLabel(s))}</strong>${s.when ? `<time>${esc(s.when)}</time>` : ''}
      <span class="lp-end-actions">${todoBtn}${showReview ? `<button type="button" class="btn sm lp-all-reviewed" data-act="all-reviewed" data-line="${line}"${S.lineMarkSaving?.has(`${p.id}:${l.id}`) ? ' disabled aria-busy="true"' : ''}>${ic('check', 14)}Mark all reviewed</button>` : ''}${showTree ? `<button type="button" class="btn sm lp-tree-reviewed" data-act="review-tree-menu" data-line="${line}" aria-haspopup="dialog"${treeSaving ? ' disabled aria-busy="true"' : ''}>Mark with Subtasks…</button>` : ''}</span>${s.state === 'done' && !s.finished ? nodeTools(l, s, [deleteTool(l, s)]) : ''}<span class="lp-open">${ic('right', 15)}</span></header>
  </article>`;
}
// A note is your own words on the page, with no bubble. It can be changed, unlike an Ask, which is what an agent read.
function noteToolsHTML(p, l, s) {
  const editable = !l.archived && !l.closed;
  const tools = [nodeTool('note-copy', 'copy', 'Copy', s, l.id)];
  if (editable) tools.push(nodeTool('note-edit', 'pen', 'Edit', s, l.id), nodeTool('line-refer', 'refer', 'Refer to this in the box', s));
  tools.push(deleteTool(l, s));
  return nodeTools(l, s, tools, S.copiedNote === `${l.id}/${s.id}`);
}
function noteItem(p, l, s, { omitTools = false } = {}) {
  const editable = !l.archived && !l.closed;
  const editing = editable && S.editNote === `${l.id}/${s.id}`, line = esc(l.id), step = esc(s.id);
  const otherFiles = (s.pendingFiles || s.files || []).filter(f => !f.image);
  const quotes = (s.refers || []).map(r => r.step && stationById(l, r.step) ? `<button type="button" class="lp-quote" data-act="line-stop" data-line="${line}" data-step="${esc(r.step)}" title="Go to ${esc(r.label)}">${quoteInner(r.label, r.words)}</button>` : `<div class="lp-quote">${quoteInner(r.label, r.words)}</div>`).join('');
  return `<section class="lp-note ${editing ? 'is-editing' : ''}" id="item-${step}" data-step="${step}"${typeof fromMark === 'function' ? fromMark(l, s) : ''}>
    ${quotes}
    ${editing ? `<textarea class="lp-note-edit" id="noteEdit" data-line="${line}" data-step="${step}" rows="5" aria-label="Note">${esc(s.text)}</textarea><div class="lp-note-acts"><button type="button" class="btn sm primary" data-act="note-save" data-line="${line}" data-step="${step}">Save</button><button type="button" class="btn sm" data-act="note-cancel">Cancel</button><span class="muted">Markdown and LaTeX</span></div>`
      : `${notePictures(p, l, s)}<div class="lp-note-words words md-words">${wordsMd(applyPendingTasks(p, l, s, s.text), p, { interactive: canToggleStepTask(l, s) })}</div>${otherFiles.length ? askFiles({ files:otherFiles }, p, Boolean(s.pendingFiles)) : ''}`}
    ${editing || omitTools ? '' : noteToolsHTML(p, l, s)}
  </section>`;
}
// A drawing is the thing itself: open it and keep drawing.
function canvasParts(p, l, s) {
  const seen = new Set(), paths = [];
  for (const item of [...(s.pictures || []), ...(s.files || [])]) {
    if (item?.path && !seen.has(item.path) && fileEntry(p, item.path)) { seen.add(item.path); paths.push(item.path); }
  }
  const words = String(s.text || '').trim();
  const refers = (s.refers || []).map(r => referForm(docsFile(p, (r.step && stationById(l, r.step)?.detail) || l.topicPath), r));
  return { words, paths, refers };
}
function canvasToolsHTML(p, l, s) {
  const readOnly = Boolean(p?.readOnly || (typeof HOSTED === 'object' && HOSTED?.read));
  const copyBtns = typeof toolCopy === 'function' ? toolCopy(s, canvasParts(p, l, s)) : [];
  const referBtn = !readOnly && !l.archived && !l.closed && (typeof actOff !== 'function' || !actOff('line-refer'))
    ? nodeTool('line-refer', 'refer', 'Refer to this in the box', s)
    : '';
  const delBtn = !readOnly && (typeof actOff !== 'function' || !actOff('yours-drop'))
    ? deleteTool(l, s)
    : '';
  return nodeTools(l, s, [...copyBtns, referBtn, delBtn], typeof copiedNow === 'function' ? Boolean(copiedNow(l, s)) : false);
}
function canvasItem(p, l, s, { omitTools = false } = {}) {
  const pics = (s.pictures || []).filter(pic => fileEntry(p, pic.path)), line = esc(l.id), step = esc(s.id);
  // A Canvas with nothing drawn on it yet has no picture: it is still there, empty, and opens as any other.
  const blank = pics.length ? null : (s.pictures || []).map(pic => canvasByPath(p, pic.path)).find(c => c && !c.hasPicture && fileEntry(p, c.source));
  const c = blank || pics.map(pic => canvasByPath(p, pic.path)).find(Boolean), name = pics[0]?.title || blank?.title || 'Drawing';
  const open = c && !l.archived && !l.closed;
  return `<section class="lp-drawing" id="item-${step}" data-step="${step}"${typeof fromMark === 'function' ? fromMark(l, s) : ''}>
    ${pics.length ? pics.map(pic => `<div class="lp-draw-view">${picturePreview(p, pic.path, pic.title)}</div>`).join('')
      : blank ? `<div class="lp-draw-view"><button type="button" class="pic-preview lp-draw-blank" ${open ? `data-act="open-canvas" data-canvas="${esc(blank.source)}" data-doc="${esc(l.topicPath)}"` : 'disabled'} aria-label="Open ${esc(name)}">${ic('pen', 18)}</button></div>`
      : '<p class="muted lp-draw-gone">The drawing is not in the folder any more.</p>'}
    ${s.text ? `<div class="lp-note-words words md-words">${wordsMd(applyPendingTasks(p, l, s, s.text), p, { interactive: canToggleStepTask(l, s) })}</div>` : ''}
    <footer class="lp-draw-foot"><strong title="${esc(name)}">${esc(name)}</strong>${pptDownloadButton(c)}${pageButton(p, c)}${open ? `<button type="button" class="btn sm line-pic-edit" data-act="open-canvas" data-canvas="${esc(c.source)}" data-doc="${esc(l.topicPath)}" title="Edit on canvas">${ic('pen', 14)}<span>Edit on canvas</span></button>` : ''}</footer>
    ${omitTools ? '' : canvasToolsHTML(p, l, s)}
  </section>`;
}
ACT['note-edit'] = el => { S.editNote = `${el.dataset.line}/${el.dataset.step}`; refreshLine(); const t = lineItem(el.dataset.step)?.querySelector('.lp-note-edit') || $('#noteEdit'); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } };
ACT['note-cancel'] = () => { S.editNote = null; refreshLine(); };
ACT['note-save'] = el => {
  const l = lineById(project(), el.dataset.line), text = (el.closest('[id^="item-"]')?.querySelector('.lp-note-edit') || $('#noteEdit'))?.value.trim();
  if (!text) { toast('A note needs some words. Delete it instead.'); return; }
  act(l, 'edit-note', { step:el.dataset.step, text }).then(() => { S.editNote = null; refreshAfterChange(); }).catch(error => toast(error.message));
};
ACT['note-copy'] = async el => {
  const p = project(), l = lineById(p, el.dataset.line), s = l && stationById(l, el.dataset.step); if (!s) return;
  const seen = new Set(), paths = [];
  for (const f of [...(s.files || []), ...(s.pictures || [])]) {
    if (f?.path && !seen.has(f.path) && fileEntry(p, f.path)) { seen.add(f.path); paths.push(f.path); }
  }
  const text = paths.length ? copyForm(p, { words:s.text, paths }, { inlineFiles:true }) : s.text;
  if (await copyText(text, 'Copied the note')) { S.copiedNote = `${l.id}/${s.id}`; setTimeout(() => { if (S.copiedNote === `${l.id}/${s.id}`) { S.copiedNote = null; } }, 1600); }
};
// Deleting a node asks twice (PE-1144): what goes, then whether you are sure. Unsent drafts ask once.
const removedWord = kind => ({ canvas:'Drawing', note:'Note', meeting:'Meeting', ask:'Ask', merge:'Merge', deliver:'Delivery', 'orch-review':'Review' })[kind] || 'Run';
// Which node was shown: an Ask's, note's or drawing's id is only its place, so the server deletes it only while it is still this one (service.js isSeen).
const nodeSeen = (l, s) => ({ kind:s.kind, when:s.when || '', text:String(s.text || '').slice(0, 400), chars:String(s.text || '').length, count:l.stations.filter(x => x.kind === s.kind).length });
function confirmDeleteNode(l, s, anchor, run) {
  const unsent = Boolean(s.unsent), name = unsent ? 'Ask' : isWork(s) ? stepLabel(s) : removedWord(s.kind), dialog = document.createElement('dialog');
  const words = String(s.kind === 'ask' ? askOnly(s.text) : s.text || s.out || s.pictures?.[0]?.title || '').replace(/\s+/g, ' ').trim();
  // The only thing on its line takes the line with it, unless a branch there has commits not merged yet.
  const seen = nodeSeen(l, s), alone = unsent && l.stations.filter(x => !x.finished).length === 1, branch = alone && !l.noBranch && !l.mergeOf && !l.archived;
  const kept = HOSTED ? (alone ? 'Nothing else is on the Task, so the Task is archived.' : unsent ? 'It can’t be brought back.' : 'You can undo it right after.')
    : alone ? `Nothing else is on the Task, so the Task goes too. You can restore it from Deleted for 7 days.${branch ? ' If its branch has commits that aren’t merged, the Task stays and only the Ask goes, for good.' : ''}` : unsent ? 'It can’t be brought back.' : 'You can restore it from Deleted for 7 days.';
  const review = isWork(s) && threadStations(l).some(x => isOrchReview(x) && x.workId === s.id);
  let sure = false;
  dialog.className = 'line-command-dialog node-delete-dialog';
  dialog.setAttribute('aria-labelledby', 'nodeDeleteTitle');
  const draw = () => {
    dialog.innerHTML = sure
      ? `<form><h2 id="nodeDeleteTitle">Are you sure?</h2><p>Agents will no longer find this ${esc(removedWord(s.kind))} in the Task. ${kept}</p><p class="command-error" role="alert" hidden></p><footer><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn danger">Yes, delete</button></footer></form>`
      : `<form><h2 id="nodeDeleteTitle">Delete ${esc(name)}?</h2>${words ? `<p class="node-delete-words">${esc(words.length > 160 ? `${words.slice(0, 159)}…` : words)}</p>` : ''}${unsent ? `<p>${kept}</p><p class="command-error" role="alert" hidden></p>` : ''}${review ? '<p>Its Orchestrator review goes with it.</p>' : ''}<footer><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn danger">Delete</button></footer></form>`;
    $('[data-cancel]', dialog).onclick = () => dialog.close();
    $('form', dialog).onsubmit = async e => {
      e.preventDefault();
      if (!unsent && !sure) { sure = true; draw(); return; }
      const submit = $('button[type="submit"]', dialog), label = submit.textContent;
      submit.disabled = true;
      submit.textContent = typeof linesT === 'function' ? linesT('Deleting…') : 'Deleting…';
      submit.setAttribute('aria-busy', 'true');
      try { await run(seen); dialog.close(); }
      catch (error) {
        const message = $('.command-error', dialog);
        if (message) { message.hidden = false; message.textContent = error.message; }
        submit.disabled = false;
        submit.textContent = label;
        submit.removeAttribute('aria-busy');
      }
    };
    // Enter pressed twice by habit never deletes.
    $('[data-cancel]', dialog).focus();
  };
  document.body.append(dialog);
  dialog.addEventListener('close', () => { dialog.remove(); if (anchor?.isConnected) anchor.focus(); });
  dialog.showModal();
  draw();
}
function restoreYours(lineId, removed) {
  const l = lineById(project(), lineId); if (!l) return;
  act(l, 'restore-yours', { removed }).then(() => refreshAfterChange()).catch(error => toast(error.message));
}
const isActiveStation = x => Boolean(x && isWork(x) && (x.state === 'active' || x.stopOne || x.asked || x.stopIn));
const isBlockedWorkStation = (l, x) => Boolean(x && isWork(x) && (isActiveStation(x) || isQueued(l, x) || (x.state === 'todo' && !x.unsent)));
function nodeBlockedByActiveRun(l, s) {
  if (!l || !s || ['note', 'canvas', 'meeting'].includes(s.kind)) return false;
  if (!(l.running || l.elsewhere)) return false;
  const list = l.stations || [];
  if (!list.some(isActiveStation)) return true;
  if (isWork(s)) return isBlockedWorkStation(l, s);
  if (isOrchReview(s)) return Boolean(s.reviewing);
  if (s.kind === 'ask' && !s.unsent) {
    const idx = list.findIndex(x => x.id === s.id);
    if (idx < 0) return false;
    let next = idx + 1;
    while (next < list.length && list[next].kind === 'ask') next++;
    const owner = list[next];
    return isBlockedWorkStation(l, owner);
  }
  return false;
}
ACT['yours-drop'] = el => {
  const l = lineById(project(), el.dataset.line), s = l && lineStation(l, el.dataset.step); if (!s) return;
  const p = project();
  if (nodeBlockedByActiveRun(l, s)) { toast('Wait for the Run to finish before deleting this.'); return; }
  confirmDeleteNode(l, s, el, async seen => {
    const result = await act(l, 'drop-yours', { step:s.id, seen }, p);
    if (S.cur !== p.id) return;
    // Deleted from its own panel (More), the panel closes with it instead of showing a Work that is gone.
    if (S.lineSel?.id === s.id && S.route.view === 'line' && S.route.line === l.id) ACT['panel-close']();
    if (S.route.view === 'line' && S.route.line === l.id && S.route.step === s.id) { S.route = { view:'line', line:l.id }; syncHash(true); }
    refreshAfterChange();
    toast(`${removedWord(s.kind)} deleted`, result?.removed ? { label:'Undo', fn:() => restoreYours(l.id, result.removed) } : null);
  });
};
// Above each card: what it is (or the agent who did it) and when, so the middle reads down as one column.
const KL_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function nodeWhen(when) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(when || ''); if (!m) return when || '';
  const d = new Date(), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return `${m[1]}-${m[2]}-${m[3]}` === today ? `${m[4]}:${m[5]}` : `${+m[3]} ${KL_MONTHS[+m[2] - 1]} ${m[4]}:${m[5]}`;
}
function kindLine(l, s) {
  if (isEnd(s)) return '';
  if (isOrchReview(s)) {
    const stopped = !s.reviewing && s.reviewStopped && typeof s.reviewStopped === 'object' ? s.reviewStopped : null;
    const info = (!s.reviewing && !stopped && s.review) || s.reviewPending || stopped || {};
    const agent = s.agent || reviewAgentOf(info);
    const whoName = agent ? agentInfo(agent).name : (info.by || 'Orchestrator reviewer');
    const mark = agent ? `<span class="lp-kl-av">${av(agent, 18)}</span>` : `<span class="lp-kl-orch-ic">${ic('orchestrate', 15)}</span>`;
    const when = s.reviewing ? (info.startedAt ? nodeWhen(info.startedAt) : '') : stopped ? (stopped.stoppedAt ? nodeWhen(stopped.stoppedAt) : '') : (s.took || (info.at ? nodeWhen(info.at) : ''));
    return `<div class="lp-kl k-orch-review">${mark}<b>${esc(whoName)}</b><span class="lp-kl-via lp-kl-orch">Orchestrator review</span>${when ? `<time title="${esc(info.at || stopped?.stoppedAt || info.startedAt || when)}">${esc(when)}</time>` : ''}</div>`;
  }
  const yours = isYours(s) || s.kind === 'ask', k = yours ? s.kind : 'work', when = yours ? s.when : s.took;
  const name = yours ? KIND[s.kind]?.label || 'Note' : s.agent && s.agent !== 'you' ? agentInfo(s.agent).name : 'You';
  const mark = !yours && s.agent && s.agent !== 'you' ? `<span class="lp-kl-av">${av(s.agent, 18)}</span>` : `<i class="mk mk-${k}"></i>`;
  return `<div class="lp-kl k-${k}">${mark}<b>${esc(name)}</b>${when ? `<time title="${esc(when)}">${esc(nodeWhen(when))}</time>` : ''}${s.kind === 'ask' && s.via && !s.unsent && !s.finishedAsk ? `<span class="lp-kl-via">${esc(s.via)}</span>` : ''}${s.kind === 'work' && typeof challengerViaHTML === 'function' ? challengerViaHTML(s) : ''}</div>`;
}
const ITEM_HTML_CACHE = new WeakMap();
function itemHTMLCacheKey(p, l, s) {
  if (!s || typeof s !== 'object' || s.unsent || isEnd(s)) return null;
  const stepKey = `${l.id}/${s.id}`;
  if (S.editNote === stepKey) return null;
  const on = S.lineSel?.id === s.id ? 1 : 0;
  const openAsk = s.kind === 'ask' && S.openAsks?.has(s.id) ? 1 : 0;
  const copied = s.kind === 'ask' ? (copiedNow(l, s) ? 1 : 0) : s.kind === 'note' ? (S.copiedNote === stepKey ? 1 : 0) : 0;
  const pendingMap = S.taskPending?.get(taskStepKey(p, l, s));
  const pendingSig = pendingMap?.size ? [...pendingMap.entries()].map(([k, v]) => `${k}=${v}`).join(',') : '';
  const carry = isWork(s) && carryWork(l) === s ? 1 : 0;
  const resend = isWork(s) && resendWork(l) === s ? 1 : 0;
  const queued = isWork(s) && isQueued(l, s) ? 1 : 0;
  const stepWf = isWork(s) ? (workflowForStep(l, s.id) || l.workflow) : l.workflow;
  const wfRev = stepWf && isWork(s) ? ([...(l.stations || [])].reverse().find(x => isWork(x) && (!(stepWf.steps?.length) || stepWf.steps.some(st => st?.workId === x.id)) && x.review && Number.isFinite(Number(x.review.p0)))?.id || '') : '';
  const hostedRead = typeof HOSTED !== 'undefined' && HOSTED?.read ? 1 : 0;
  return [
    p?.id || '', p?.files?.length || 0, p?.pictures?.length || 0,
    l.id, l.archived ? 1 : 0, l.closed ? 1 : 0, l.running ? 1 : 0, l.elsewhere ? 1 : 0, lineState(l), l.stations?.length || 0,
    s.id, s.kind, s.state || '', s.off || '', s.stopWhy || '', s.stopOne ? 1 : 0,
    s.reviewed ? 1 : 0, s.passed ? 1 : 0, s.rating || '', s.ratingNote || '',
    s.asked ? 1 : 0, s.waitingReply ? 1 : 0, s.canContinue ? 1 : 0,
    s.reviewing ? 1 : 0, s.finishedAsk ? 1 : 0,
    s.took || '', s.when || '', s.via || '',
    s.diff?.add || 0, s.diff?.del || 0,
    s.review?.score ?? '', s.review?.verdict || '', s.review?.ignored ? 1 : 0, s.review?.p0 ?? '', s.review?.p1 ?? '', s.review?.p2 ?? '', s.review?.p3 ?? '',
    s.reviewStopped?.stopWhy || '', s.asking?.kind || '', s.questions?.length || 0,
    l.asking?.kind || '', l.asking?.requestId || '', l.asking?.step || '', Array.isArray(l.questions) ? l.questions.length : 0, isWaitingReplyLine(l) ? 1 : 0,
    s.pictures?.length || 0, s.outputs?.length || 0, s.files?.length || 0,
    on, openAsk, copied, pendingSig, carry, resend, queued, wfRev, hostedRead,
    S.agents?.length || 0, S.schedules?.length || 0,
    stepWf?.state || '', stepWf?.resultStepId || stepWf?.resultWorkId || '',
    typeof S.thisComputer === 'boolean' ? (S.thisComputer ? 1 : 0) : 0,
  ].join('\u0001');
}
function itemHTML(p, l, s) {
  const key = itemHTMLCacheKey(p, l, s);
  const stepWf = isWork(s) ? (workflowForStep(l, s.id) || l.workflow) : l.workflow;
  if (key !== null) {
    const hit = ITEM_HTML_CACHE.get(s);
    if (
      hit && hit.key === key &&
      hit.text === s.text && hit.out === s.out && hit.why === s.why && hit.now === s.now &&
      hit.pFiles === p?.files && hit.pPics === p?.pictures &&
      hit.review === s.review && hit.asking === s.asking && hit.questions === s.questions &&
      hit.lAsking === l.asking && hit.lQuestions === l.questions &&
      hit.outputs === s.outputs && hit.pictures === s.pictures && hit.files === s.files &&
      hit.refers === s.refers && hit.wf === stepWf
    ) {
      return hit.html;
    }
  }
  const html = isOrchReview(s) ? orchReviewItem(p, l, s) : s.kind === 'ask' ? askItem(p, l, s) : s.kind === 'note' ? noteItem(p, l, s) : s.kind === 'canvas' ? canvasItem(p, l, s) : s.kind === 'meeting' && typeof meetingItem === 'function' ? meetingItem(p, l, s) : isEnd(s) ? endItem(p, l, s) : workItem(p, l, s);
  if (key !== null) {
    ITEM_HTML_CACHE.set(s, {
      key,
      text:s.text, out:s.out, why:s.why, now:s.now,
      pFiles:p?.files, pPics:p?.pictures,
      review:s.review, asking:s.asking, questions:s.questions,
      lAsking:l.asking, lQuestions:l.questions,
      outputs:s.outputs, pictures:s.pictures, files:s.files,
      refers:s.refers, wf:stepWf,
      html,
    });
  }
  return html;
}
function threadHTML(p, l) {
  // New Canvas now lives cleanly in the composer bar beside +, keeping the bottom of the thread uncluttered.
  return `${typeof scheduleOriginHTML === 'function' ? scheduleOriginHTML(p, l) : ''}${threadStations(l).map(s => { const item = itemHTML(p, l, s); return item ? (isEnd(s) || s.state !== 'todo' ? kindLine(l, s) : '') + item : ''; }).join('')}`;
}
// The real Canvas opens; what you draw comes back as a Canvas node at the end of this line.
ACT['line-draw'] = el => {
  const p = project(), l = lineById(p, S.route.line), form = $('.lp-dock .composer');
  if (l && form) openDrawing(p, form, { from:el, toLine:l.slug }).catch(error => toast(error.message));
};

// ---------- The detail of one piece of work, on the right ----------
const workPanelDocked = () => innerWidth > 860 && !(typeof EMBED !== 'undefined' && EMBED);
const panelPopAllowed = (page = $('#linePage')) => workPanelDocked() && !page?.classList?.contains('has-browser');
let panelRoute = null;
// The Line-width and panel-slide animations of an opening panel. A close or a new Work cancels both, so the Line cannot keep moving after the panel is gone.
let panelEntryAnims = [];
function cancelPanelEntryAnims() {
  for (const anim of panelEntryAnims) { try { anim.cancel(); } catch {} }
  panelEntryAnims = [];
}
function selectedStep(l, r) {
  const s = r.step && lineStation(l, r.step);
  // A stop not reached yet has nothing to show.
  if (s && s.kind !== 'ask' && !(isEnd(s) && s.state === 'todo')) return s;
  // A Work (or Orchestrator review) opened by you stays open across live refreshes.
  if (r === panelRoute && S.lineSel && (isWork(S.lineSel) || isOrchReview(S.lineSel))) {
    const reading = lineStation(l, S.lineSel.id);
    if (reading) return reading;
  }
  // Your words are in the file. What answered them is what opens when an Ask step is deep-linked.
  const answer = s?.kind === 'ask' && l.stations.slice(s.index + 1).find(x => isWork(x) && x.state !== 'todo');
  if (answer && workPanelDocked()) return answer;
  if (S.panelShut === l.id || !workPanelDocked()) return null;
  // The line's Topic comes first, while no Work is picked (PE-457, merge.js).
  if (typeof topicFirst === 'function' && topicFirst(project(), l)) return null;
  // The Line page asks everything an agent asks beside its request, so no panel opens by itself over it.
  const blockingTool = l.stations.find(x => isWork(x) && x.asking?.kind === 'tool' && x.asking.isBlocking !== false);
  if (typeof lineTasksMode === 'function' && lineTasksMode()) return null;
  if (blockingTool) return blockingTool;
  return l.stations.find(s => isWork(s) && (s.asked || s.questions?.length)) || l.stations.find(s => isWork(s) && (s.waitingReply || s.state === 'wait')) || latestWork(l) || null;
}
