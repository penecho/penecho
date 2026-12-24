// A project's memory and files.
// ---------- Memory and files ----------
function readerHost(p, path) {
  const doc = docById(path, p);
  // A copy from earlier shows at once, and the file as it is now takes its place.
  if (doc) { if (docMtimeOf(p, path) > doc.mtime) setTimeout(refreshReaders, 0); return Reader.html(doc, p); }
  loadDoc(p, path).then(() => {
    if (project()?.id !== p.id) return;
    // On Docs, only a real Docs page gets its stage redrawn; the old Memory fallback is a whole-page Reader.
    const info = docsInfoOf(p);
    if (S.route.view === 'docs' && info?.docs) refreshDocsStage(p);
    else if (S.route.view === 'docs' && info?.failed) render();
    else if (['memory', 'doc', 'line'].includes(S.route.view)) render();
  }).catch(error => toast(error.message));
  return '<div class="reader-loading">Opening…</div>';
}
// The Topics update card sits above the bottom controls.
function growNote(id) {
  let host = $('#growNotes'), el = $(`#${id}`);
  if (!host) { host = document.createElement('div'); host.id = 'growNotes'; document.body.append(host); }
  if (!el) { el = document.createElement('div'); el.id = id; el.className = 'grow-note'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); host.append(el); }
  return el;
}
// When an agent makes or changes a Topic, a card says which and where it stands, and the Topics tab wears a fading highlight.
let topicNoteTimer = 0;
function announceTopics(p, fresh) {
  if (!fresh.length || project()?.id !== p.id || p.projectTopics === false) return;
  renderProjbar();
  if (S.route.view === 'topics') { if (typeof refreshTopicsPage === 'function') refreshTopicsPage(); return; }
  if (S.route.view === 'home' && typeof refreshDesk === 'function') refreshDesk();
  const el = growNote('topicNote'), last = fresh[fresh.length - 1];
  const head = fresh.length > 1 ? `${fresh.length} Topics updated` : last.isNew ? 'New Topic' : 'Topic updated';
  el.innerHTML = `<button type="button" class="mem-note topic-note" data-act="topic-note-open" data-topic="${esc(last.path)}">
    <span class="mem-note-icon">${ic('note', 18)}<i>${ic('spark', 11)}</i><i>${ic('spark', 9)}</i><i>${ic('spark', 7)}</i></span>
    <span class="mem-note-text"><strong>${head}</strong><span><b>${esc(last.title)}</b>${last.status ? ` · ${esc(last.status)}` : ''}</span></span>
  </button><button type="button" class="mem-note-x" data-act="topic-note-close" aria-label="Close">${ic('x', 14)}</button>`;
  el.hidden = false; el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  clearTimeout(topicNoteTimer);
  topicNoteTimer = setTimeout(() => { el.hidden = true; }, 9000);
}
ACT['topic-note-open'] = el => { $('#topicNote').hidden = true; go({ view:'topics', topic:el.dataset.topic }); };
ACT['topic-note-close'] = () => { $('#topicNote').hidden = true; };
// An earlier MEMORY.md back, from the versions PenEcho and the memory command keep. Undo puts the one it replaced back.
ACT['memory-recover'] = async el => {
  const p = project();
  let versions;
  try { ({ versions } = await api(`${pathFor(p.id)}/memory-versions`)); } catch (error) { toast(error.message); return; }
  if (!versions.length) { toast('No earlier version is kept.'); return; }
  const when = at => new Date(at).toLocaleString('en', { month:'short', day:'numeric', hour:'2-digit', minute:'2-digit' });
  openMenu(el, versions.map(v => ({ label:`${when(v.at)}${v.lines == null ? '' : ` · ${plural(v.lines, 'line', 'lines')}`}`, icon:'undo', fn:() => restoreMemory(p, v.id) })), { align:'right' });
};
async function restoreMemory(p, id) {
  try {
    const { undo } = await api(`${pathFor(p.id)}/memory-restore`, { method:'POST', body:{ id } });
    await loadDoc(p, 'MEMORY.md', { force:true });
    await loadState(p.id, { force:true });
    render();
    toast('MEMORY.md is back to that version.', undo ? { label:'Undo', fn:() => restoreMemory(p, undo) } : undefined);
  } catch (error) { toast(error.message); }
}
function memoryHTML(p) {
  loadMemoryLists(p);
  return `<div class="page doc-page memory-page">
    <div class="mem-body">
      <div class="reader-host" id="readerHost">${readerHost(p, 'MEMORY.md')}</div>
      <aside class="mem-side" id="memSide" aria-label="What agents remember and project files">${memSideHTML(p)}</aside>
    </div>
    <div class="dock-wrap doc-dock">${composerHTML('mem-' + p.id, { placeholder:'Add what every agent here should know', on:'doc' })}</div>
  </div>`;
}
// What each agent has saved about this project and the project's own files, read as they are now each time you come here.
function loadMemoryLists(p) {
  const had = S.memLists?.[p.id];
  if (S.memLoading === p.id || (had && Date.now() - had.at < 15000)) return;
  S.memLoading = p.id;
  api(`${pathFor(p.id)}/memory`).then(lists => {
    (S.memLists ||= {})[p.id] = { ...lists, at:Date.now() };
    const side = $('#memSide');
    if (side && project()?.id === p.id) side.innerHTML = memSideHTML(p);
    if (typeof refreshDocsSide === 'function') refreshDocsSide(p);
  }).catch(() => { /* A server not restarted yet has no lists. The page still reads without them. */ }).finally(() => { S.memLoading = ''; });
}
const MEM_SHOWN = 5;
const memRow = (attrs, name, about) => `<button type="button" class="mem-row" ${attrs}><span><strong>${esc(name)}</strong>${about ? `<small>${esc(about)}</small>` : ''}</span></button>`;
function memGroup(key, head, rows) {
  const open = S.memOpen?.has(key);
  return `<section class="mem-group"><h3>${head}<small>${rows.length}</small></h3>${(open ? rows : rows.slice(0, MEM_SHOWN)).join('')}${rows.length > MEM_SHOWN && !open ? `<button type="button" class="link mem-all" data-act="mem-show-all" data-key="${esc(key)}">Show all ${rows.length}</button>` : ''}</section>`;
}
function memSideHTML(p) {
  const lists = S.memLists?.[p.id]; if (!lists) return '';
  const files = lists.files.map(f => f.rule ? memRow(`data-act="open-project-rule" data-file="${esc(f.name)}"`, f.name, shortPath(p.vault.code[0]?.path || '')) : memRow(`data-act="open-branch-doc" data-line="${esc(f.line)}" data-path="${esc(f.path)}" title="${esc(f.path)}"`, f.name, f.branch));
  return [
    files.length ? memGroup('files', `${ic('doc', 16)}<span>Project files</span>`, files) : '',
    ...lists.agents.map(a => memGroup(a.agent, `${av(a.agent, 20)}<span>${esc(agentInfo(a.agent).name)}</span>`, a.rows.map(r => memRow(`data-act="open-agent-note" data-agent="${esc(a.agent)}" data-id="${esc(r.id)}"`, r.name, r.about)))),
  ].join('');
}
ACT['mem-show-all'] = el => { (S.memOpen ||= new Set()).add(el.dataset.key); const side = $('#memSide'); if (side) side.innerHTML = memSideHTML(project()); };
ACT['open-agent-note'] = async el => {
  try { const { name, md } = await api(`${pathFor(S.cur)}/memory/read?agent=${encodeURIComponent(el.dataset.agent)}&id=${encodeURIComponent(el.dataset.id)}`); showViewer(name, md, true); } catch (error) { toast(error.message); }
};
ACT['open-project-rule'] = async el => {
  try { const { name, md } = await api(`${pathFor(S.cur)}/memory/read?file=${encodeURIComponent(el.dataset.file)}`); showViewer(name, md, true); } catch (error) { toast(error.message); }
};
// What you add goes under What matters, where the next agent looks, and not after Landed at the end of the file.
function addedToMemory(doc, text, refs) {
  // Your own one-line note is a line under Decisions; anything longer goes under its own heading at the end, where the memory command leaves it alone.
  const decisions = doc.md.match(/^## Decisions[ \t]*$/m), line = text.trim();
  if (decisions && !doc.md.match(/^## What matters[ \t]*$/m)) {
    if (line && !line.includes('\n') && !refs.length) {
      const from = decisions.index + decisions[0].length, rest = doc.md.slice(from), end = rest.search(/^## /m), now = (end < 0 ? rest : rest.slice(0, end)).trim().replace(/^Nothing yet\.$/, '');
      const before = `${doc.md.slice(0, from)}\n\n${now ? `${now}\n` : ''}`;
      doc.lastAddedAt = before.split('\n').length;
      return `${before}- ${line.replace(/^[-*]\s+/, '')}\n${end < 0 ? '' : `\n${rest.slice(end)}`}`;
    }
    return appendedMd(doc, text, refs);
  }
  const head = doc.md.match(/^## What matters[ \t]*$/m);
  if (!head) return appendedMd(doc, text, refs);
  const from = head.index + head[0].length, rest = doc.md.slice(from), end = rest.search(/^## /m), now = (end < 0 ? rest : rest.slice(0, end)).trim().replace(/^Nothing recorded yet\.$/, '');
  const words = text.trim(), entry = [words && !words.includes('\n') ? `- ${words}` : words, ...refs.map(f => { const rel = relPath(doc.path, f.path); return /\.(png|jpe?g|gif|webp|svg)$/i.test(f.name) ? `![${f.name}](${rel})` : `[${f.name}](${rel})`; })].filter(Boolean).join('\n\n');
  const before = `${doc.md.slice(0, from)}\n\n${now ? `${now}\n` : ''}`;
  doc.lastAddedAt = before.split('\n').length;
  return `${before}${entry}\n${end < 0 ? '' : `\n${rest.slice(end)}`}`;
}
function docHTML(p, r) {
  const doc = docById(r.doc, p), isNote = docKind(p, r.doc) === 'note', owner = lineOfDoc(p, { path:r.doc }), step = owner?.stations.find(s => s.detail === r.doc);
  const back = typeof docBackTarget === 'function' ? docBackTarget(p, r.doc) : null;
  const backBtn = back ? `<button type="button" class="ghost" data-act="doc-back">${ic('left', 16)}${esc(back.label)}</button>`
    : owner ? `<button type="button" class="ghost" ${step ? `data-act="open-step" data-step="${esc(step.id)}"` : 'data-act="open-line"'} data-line="${esc(owner.id)}">${ic('left', 16)}${esc(owner.title)}</button>`
    : `<button type="button" class="ghost" data-act="go-view" data-view="home">${ic('left', 16)}${esc(p.name)}</button>`;
  return `<div class="page doc-page">
    <div class="doc-back">${backBtn}<strong>${esc(doc?.title || r.doc)}</strong>
      <span class="doc-hint">${isNote ? `<button type="button" class="btn sm" data-act="hand-note" data-doc="${esc(r.doc)}">${ic('spark', 14)}Hand to an agent</button>` : ''}<button type="button" class="icon-btn" data-act="how-it-works" aria-label="How this folder works" title="How this folder works">${ic('hint', 18)}</button></span></div>
    <div class="reader-host" id="readerHost">${readerHost(p, r.doc)}</div>
    <div class="dock-wrap doc-dock">${composerHTML('doc-' + r.doc, { placeholder:'Add to this file. Images and files become references in the Markdown.', on:'doc' })}</div>
  </div>`;
}
SEND.doc = async ({ text, files }) => {
  const p = project(), r = S.route, path = r.view === 'memory' || (r.view === 'docs' && (!r.doc || r.doc === 'MEMORY.md')) ? 'MEMORY.md' : r.doc, doc = await loadDoc(p, path, { force:true }), host = $('.reader'), line = allLines(p).find(l => l.topicPath === path);
  // Words added to a Topic's file are one more thing asked, the same as anywhere else.
  if (line) {
    await sendFeedback(line, { text, files });
    const fresh = await loadDoc(project(), path, { force:true });
    Reader.refresh(host, fresh, project());
    Reader.flashEnd(host, fresh);
    return;
  }
  const refs = files.length ? await uploadFiles(p, files, 'files') : [];
  await saveDoc(p, doc, path === 'MEMORY.md' ? addedToMemory(doc, text, refs) : appendedMd(doc, text, refs));
  await loadState(p.id, { force:true });
  // MEMORY.md on the Docs page is a list of its lines, so the page reads its counts again rather than a Reader.
  if (S.route.view === 'docs' && path === 'MEMORY.md') { await loadDocs(p, { force:true }); refreshDocsPage(p); }
  else if (host) { Reader.refresh(host, doc, project()); Reader.flashEnd(host, doc); }
};
