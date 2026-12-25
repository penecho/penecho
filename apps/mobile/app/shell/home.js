// The account-wide pages: Dashboard (#/), My Canvases (#/canvases), Notes & cards (#/notes) and MeetCue (#/meetcue).
// The same pages for a guest and a signed-in account: local projects always, Cloud and Mac projects once signed in.
import { $, $$, esc, ic, timeAgo, plain, markdown, debounce, credits, slugify } from './util.js';
import { ui, href, go, route, setTop, openCanvas, guestAllowance, setDrawer, askText, openSheet, sheetHead } from './app.js';
import { store, projectByRef, loadProject, cachedProject, railView, isUnread, prefs, projectFileUrl,
  writeProjectText, quickCanvasProject, canvasName } from './data.js';
import { listLocalLines } from '../shared/local-lines.js';
import { currentAccount, cloudJson, cloudFetch } from '../shared/cloud.js';

const MY = 'my-canvases';
const whereOf = p => !p ? '' : p.group === 'ipad' ? (p.kind === 'icloud' ? 'iCloud Drive' : 'On this iPad') : p.group === 'mac' ? 'On my Mac' : 'In Cloud';

// ---------- what the Dashboard gathers ----------
async function allLines() {
  const out = [];
  for (const p of store.projects.filter(x => x.system !== MY)) {
    if (p.group === 'ipad') {
      for (const l of await listLocalLines(p.root, p.folder).catch(() => [])) {
        out.push({ id:l.slug, title:l.title, state:'done', running:false, updatedAt:Date.parse(l.updatedAt) || 0, lastText:l.lastText, local:true, ref:p.ref, project:p });
      }
    } else {
      const state = cachedProject(p.ref);
      const lines = state && !state.provisional ? state.lines : railView(p);
      for (const l of lines) out.push({ ...l, ref:p.ref, project:p });
    }
  }
  return out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

// Canvases from every iPad project, Cloud projects already read, and the account's My Canvases.
async function allCanvases({ cloud = true } = {}) {
  const out = [];
  for (const p of store.projects.filter(x => x.group === 'ipad')) {
    const state = await loadProject(p.ref).catch(() => null);
    for (const c of state?.canvases || []) out.push({ kind:'project', ref:p.ref, path:c.path, name:c.name, mtime:c.mtime, where:p.name, project:p, files:state.files });
  }
  for (const p of store.projects.filter(x => x.group !== 'ipad' && x.system !== MY)) {
    const state = cachedProject(p.ref);
    for (const c of state?.canvases || []) {
      const pic = (state.raw?.pictures || []).find(x => x.source === c.path)?.path || '';
      out.push({ kind:'project', ref:p.ref, path:c.path, name:c.name, mtime:c.mtime, where:p.name, project:p, picture:pic });
    }
  }
  if (cloud && currentAccount()) {
    try {
      const said = await cloudJson('/api/v1/my-canvases');
      for (const c of said?.canvases || []) {
        if (!c?.source && !c?.canvas) continue;
        const path = c.source || c.path;
        out.push({ kind:'my', ref:`cloud:${MY}`, key:MY, path, name:c.title || canvasName(path || 'Canvas'), mtime:Date.parse(c.updatedAt || c.at) || c.mtime || 0, where:'My Canvases', picture:c.path && c.path !== path ? c.path : '' });
      }
      for (const c of said?.library || []) out.push({ kind:'library', id:c.id, name:c.title || 'Untitled Canvas', mtime:Date.parse(c.updatedAt) || 0, where:c.group || 'My Canvases', thumbnail:c.thumbnail || '' });
    } catch { /* Offline: iPad Canvases still show. */ }
  }
  return out.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
}

const thumbCache = new Map();
async function thumbFor(c) {
  const id = c.kind === 'library' ? `lib|${c.id}` : `${c.ref}|${c.path}`;
  if (thumbCache.has(id)) return thumbCache.get(id);
  let url = '';
  try {
    if (c.kind === 'library' && c.thumbnail) {
      const r = await cloudFetch(c.thumbnail, { headers:{ accept:'image/*' } });
      if (r.ok) url = URL.createObjectURL(await r.blob());
    } else if (c.kind === 'my' && c.picture) {
      const r = await cloudFetch(`/api/v1/line-projects/${MY}/file?path=${encodeURIComponent(c.picture)}`, { headers:{ accept:'*/*' } });
      if (r.ok) url = URL.createObjectURL(await r.blob());
    } else if (c.kind === 'project') {
      const png = c.picture || c.path.replace(/\.penecho\.json$/i, '.png');
      if (c.picture || (c.files || []).some(f => f.path === png)) url = await projectFileUrl(c.ref, png);
    }
  } catch { url = ''; }
  thumbCache.set(id, url);
  return url;
}

function canvasCard(c, i) {
  return `<button class="canvas-card" data-act="open-any-canvas" data-i="${i}">
    <div class="canvas-preview" data-thumb-i="${i}"></div>
    <div class="canvas-meta"><b>${esc(c.name)}</b><span>${esc([c.where, timeAgo(c.mtime)].filter(Boolean).join(' · '))}</span></div>
  </button>`;
}
export const newCanvasTile = (ref = '') => `<button class="canvas-card is-new" data-act="quick-canvas"${ref ? ` data-ref="${esc(ref)}"` : ''}>
    <div class="canvas-preview"><span class="new-plus">${ic('plus', 22)}</span></div>
    <div class="canvas-meta"><b>New Canvas</b></div>
  </button>`;
let shownCanvases = [];
function fillThumbs(root) {
  for (const el of $$('[data-thumb-i]', root).slice(0, 24)) {
    const c = shownCanvases[Number(el.dataset.thumbI)];
    if (!c) continue;
    thumbFor(c).then(url => { if (url && el.isConnected) el.innerHTML = `<img src="${esc(url)}" alt="" loading="lazy">`; });
  }
}

// One status mark per line, as on penecho.ai: working, needs you, to review, done, or a note written on this iPad.
export function statusIcon(l) {
  if (l.state === 'run') return `<span class="lr-ic s-run" title="Working">${ic('loader', 16)}</span>`;
  if (l.state === 'wait') return `<span class="lr-ic s-wait" title="Needs you">${ic('question', 16)}</span>`;
  if (l.state === 'review') return `<span class="lr-ic s-review" title="To review">${ic('eye', 16)}</span>`;
  if (l.local) return `<span class="lr-ic s-note" title="Note">${ic('note', 16)}</span>`;
  if (l.state === 'stopped') return `<span class="lr-ic s-stop" title="Stopped">${ic('stop', 15)}</span>`;
  return `<span class="lr-ic s-done" title="Done">${ic('check', 16)}</span>`;
}
export function lineRowHTML(l, { showProject = true } = {}) {
  const unread = l.local ? false : isUnread(l.ref, l);
  const text = l.lastText || '';
  const newline = text.indexOf('\n');
  const first = newline === -1 ? text : text.slice(0, newline);
  const snippet = plain(first.trim() === l.title ? (newline === -1 ? '' : text.slice(newline + 1)) : text, 150);
  const sub = [showProject ? l.project?.name : '', snippet].filter(Boolean).join(' · ');
  return `<a class="line-row" href="${href.line(l.ref, l.id)}">
    ${statusIcon(l)}
    <div class="line-row-main">
      <div class="line-row-title">${esc(l.title)}</div>
      ${sub ? `<p class="line-row-snippet">${esc(sub)}</p>` : ''}
    </div>
    <div class="line-row-tail">${unread ? '<span class="dot violet" aria-label="Unread"></span>' : ''}<span class="line-time">${esc(timeAgo(l.updatedAt))}</span></div>
  </a>`;
}

// ---------- Home ----------
// Canvases first (the iPad's main job), then what waits on the person and what is working, then recent lines.
export async function renderHome(main, current) {
  const account = currentAccount();
  setTop({ title:'Home' });
  const projects = store.projects.filter(p => p.system !== MY);
  const remote = projects.some(p => p.group !== 'ipad');
  const paint = (lines, canvases) => {
    if (!current()) return;
    const needs = lines.filter(l => l.state === 'wait' || l.state === 'review'), working = lines.filter(l => l.state === 'run');
    const recent = lines.filter(l => !needs.includes(l) && !working.includes(l)).slice(0, 8);
    const scroll = $('.scroll-area', main)?.scrollTop || 0;
    const { limits } = guestAllowance();
    const showHint = !account && !prefs.get('guestHintHidden', false);
    const wide = main.clientWidth > 760;
    shownCanvases = (canvases || []).slice(0, wide ? 7 : 5);
    const pairCard = (title, list, empty) => `<section class="card"><div class="card-head"><h2>${title}</h2><span class="count-badge">${list.length}</span></div>
      ${list.length ? `<div class="card-rows">${list.slice(0, 5).map(l => lineRowHTML(l)).join('')}</div>` : `<p class="card-empty">${empty}</p>`}</section>`;
    main.innerHTML = `<div class="scroll-area"><div class="page-wrap home">
      ${showHint ? `<div class="hint-strip" id="guestHint">${ic('spark', 16)}<span class="hint-copy">${esc(limits)} on this iPad</span>
        <button class="btn link" data-act="sign-in">Sign in</button><button class="sheet-close" data-act="hide-hint" aria-label="Dismiss">${ic('close', 16)}</button></div>` : ''}
      <section class="home-section" aria-labelledby="homeCanvases">
        <div class="section-head"><h2 id="homeCanvases">Canvases</h2>${(canvases || []).length > shownCanvases.length ? `<a class="btn link" href="${href.page('canvases')}">All</a>` : ''}</div>
        <div class="canvas-grid">${newCanvasTile()}${canvases == null ? '' : shownCanvases.map(canvasCard).join('')}</div>
        ${canvases == null ? '<div class="loading">Loading</div>' : ''}
      </section>
      ${remote ? `<div class="home-pair">${pairCard('Needs you', needs, 'Nothing waits on you.')}${pairCard('Working', working, 'Nothing is running.')}</div>` : ''}
      <section class="card" aria-labelledby="homeLines">
        <div class="card-head"><h2 id="homeLines">${remote ? 'Recent' : 'Lines'}</h2></div>
        ${recent.length ? `<div class="card-rows">${recent.map(l => lineRowHTML(l)).join('')}</div>`
          : `<p class="card-empty">${projects.length ? `Notes and asks you write in a project show here.` : 'Make a project to keep notes and canvases together.'}</p>`}
      </section>
    </div></div>`;
    $('.scroll-area', main).scrollTop = scroll;
    fillThumbs(main);
  };
  let lines = await allLines();
  paint(lines, null);
  const canvases = await allCanvases();
  paint(lines, canvases);
  // Lines move while agents work: read Cloud projects' summaries again now and then.
  const timer = setInterval(async () => { if (document.hidden || !current()) return; lines = await allLines(); if (!main.contains(document.activeElement)) paint(lines, canvases); }, 15000);
  return () => clearInterval(timer);
}

// ---------- My Canvases and Notes & cards ----------
export async function renderCanvases(main, current) {
  setTop({ title:'Canvases', find:false });
  main.innerHTML = `<div class="scroll-area"><div class="page-wrap enter">
    <div class="search-row"><label class="search-box">${ic('search', 17)}<input type="search" id="libSearch" aria-label="Search canvases" placeholder="Search canvases" autocomplete="off" enterkeyhint="search"></label></div>
    <div id="libBody"><div class="loading">Loading</div></div></div></div>`;
  const all = await allCanvases();
  if (!current()) return null;
  const body = $('#libBody', main), input = $('#libSearch', main);
  const show = () => {
    const q = input.value.trim().toLowerCase();
    shownCanvases = all.filter(c => !q || `${c.name} ${c.where}`.toLowerCase().includes(q));
    body.innerHTML = `<div class="canvas-grid">${q ? '' : newCanvasTile()}${shownCanvases.map(canvasCard).join('')}</div>${q && !shownCanvases.length ? '<p class="card-empty">No canvas matches.</p>' : ''}`;
    fillThumbs(body);
  };
  input.addEventListener('input', debounce(show, 120));
  show();
  return null;
}

// Local notes are Markdown files in an iPad project's docs/notes/; Cloud notes are the account's Notes & cards.
async function localNotes() {
  const out = [];
  for (const p of store.projects.filter(x => x.group === 'ipad')) {
    const state = await loadProject(p.ref).catch(() => null);
    for (const d of state?.docs || []) if (/^docs\/notes\//.test(d.path)) out.push({ kind:'local', ref:p.ref, path:d.path, title:d.name, where:p.name, at:d.mtime || 0 });
  }
  return out;
}
let cloudNotes = [];
async function fetchCloudNotes(query = '') {
  if (!currentAccount()) return [];
  const said = await cloudJson(`/api/v1/notes?limit=48&view=card&sort=recent${query ? `&query=${encodeURIComponent(query)}` : ''}`);
  return (said?.notes || []).filter(e => e && e.saved !== false && e.note).map(e => ({ kind:'cloud', id:e.id, title:e.note.title || 'Untitled note',
    where:e.note.category?.label || e.documentTitle || 'Notes & cards', at:e.updatedAt || 0, summary:e.note.summary || '', entry:e }));
}

export async function renderNotes(main, current) {
  setTop({ title:'Notes', right:`<button class="tb-action primary" data-act="new-note">${ic('plus', 17)}<span class="tb-label">New note</span></button>`, find:false });
  main.innerHTML = `<div class="scroll-area"><div class="page-wrap enter">
    <div class="search-row"><label class="search-box">${ic('search', 17)}<input type="search" id="noteSearch" aria-label="Search notes" placeholder="Search notes" autocomplete="off" enterkeyhint="search"></label></div>
    <div id="noteBody"><div class="loading">Loading</div></div></div></div>`;
  const [local, cloud] = await Promise.all([localNotes(), fetchCloudNotes().catch(() => null)]);
  if (!current()) return null;
  cloudNotes = cloud || [];
  const body = $('#noteBody', main), input = $('#noteSearch', main);
  const show = list => {
    const q = input.value.trim().toLowerCase();
    const items = list.filter(n => !q || `${n.title} ${n.where} ${n.summary || ''}`.toLowerCase().includes(q)).sort((a, b) => (b.at || 0) - (a.at || 0));
    body.innerHTML = items.length ? `<div class="list-card">${items.map(n => `<a class="simple-row" href="${n.kind === 'local' ? href.doc(n.ref, n.path) : '#/notes'}" ${n.kind === 'cloud' ? `data-act="open-cloud-note" data-id="${esc(n.id)}"` : ''}>
        <span class="row-ic">${ic('note', 17)}</span><div class="simple-row-main"><b>${esc(n.title)}</b><span>${esc([n.where, n.kind === 'local' ? 'On this iPad' : 'Cloud', timeAgo(n.at)].filter(Boolean).join(' · '))}</span></div></a>`).join('')}</div>`
      : `<div class="list-card"><div class="empty-row">${q ? 'No note matches.' : 'No saved notes or cards yet.'}</div></div>`;
    if (cloud == null && currentAccount()) body.insertAdjacentHTML('beforeend', '<p class="quiet-note">Cloud notes could not be read right now.</p>');
  };
  let ticket = 0;
  input.addEventListener('input', debounce(async () => {
    const mine = ++ticket, q = input.value.trim();
    show([...local, ...cloudNotes]);
    if (q && currentAccount()) {
      const found = await fetchCloudNotes(q).catch(() => null);
      if (found && mine === ticket && current()) show([...local, ...found, ...cloudNotes.filter(n => !found.some(f => f.id === n.id))]);
    }
  }, 220));
  show([...local, ...cloudNotes]);
  return null;
}

function blocksText(note) {
  const parts = [];
  if (note.subtitle) parts.push(`*${note.subtitle}*`);
  if (note.summary) parts.push(note.summary);
  for (const b of note.blocks || []) {
    const t = b.text || b.md || b.markdown || b.content || b.body || (Array.isArray(b.items) ? b.items.map(x => `- ${typeof x === 'string' ? x : x.text || ''}`).join('\n') : '');
    if (b.title || b.label) parts.push(`### ${b.title || b.label}`);
    if (typeof t === 'string' && t.trim()) parts.push(t);
    if (b.question) parts.push(`**${b.question}**`);
    if (b.answer) parts.push(b.answer);
  }
  return parts.join('\n\n');
}

// ---------- MeetCue ----------
export async function renderMeetcue(main, current) {
  setTop({ title:'MeetCue', find:false });
  main.innerHTML = '<div class="scroll-area"><div class="page-wrap enter"><div class="loading">Loading</div></div></div>';
  const page = $('.page-wrap', main);
  if (!currentAccount()) {
    page.innerHTML = `<div class="empty-card"><b>Meeting minutes</b><p>Sign in to see minutes from your linked MeetCue account.</p><button class="btn link" data-act="sign-in">Sign in</button></div>`;
    return null;
  }
  let status = null, meetings = [];
  try { status = await cloudJson('/api/v1/meetcue'); } catch (error) { status = { error:error.message }; }
  if (status?.linked) { try { meetings = (await cloudJson('/api/v1/meetcue/meetings?limit=50')).meetings || []; } catch (error) { status.error = error.message; } }
  if (!current()) return null;
  if (!status?.linked) {
    page.innerHTML = `<div class="empty-card"><b>${status?.available === false ? 'MeetCue is not available yet' : 'Connect MeetCue'}</b>
      <p>${status?.error ? esc(status.error) : 'Connect your MeetCue account on penecho.ai, then its meeting minutes show here.'}</p>
      ${status?.available === false ? '' : '<a class="btn" href="https://penecho.ai/dashboard.html#meetcue" target="_blank" rel="noopener">Connect on penecho.ai</a>'}</div>`;
    return null;
  }
  const who = status.link?.meetcueUser;
  page.innerHTML = `<div class="action-bar"><h2 class="action-bar-title">Meetings</h2>${who ? `<span class="quiet-note">${esc(who.name || who.email || '')}</span>` : ''}</div>
    ${meetings.length ? `<div class="list-card">${meetings.map(m => `<a class="simple-row" href="#/meetcue/${encodeURIComponent(m.id)}">
      <span class="row-ic">${ic('mic', 17)}</span><div class="simple-row-main"><b>${esc(m.title || 'Meeting')}</b>
      <span>${esc([m.started_at ? new Date(m.started_at).toLocaleString(undefined, { month:'short', day:'numeric', hour:'numeric', minute:'2-digit' }) : '',
        m.duration_ms ? `${Math.max(1, Math.round(m.duration_ms / 60000))} min` : '', m.project?.name || ''].filter(Boolean).join(' · '))}</span>
      ${m.gist ? `<span class="row-snippet">${esc(plain(m.gist, 160))}</span>` : ''}</div>
      ${m.minutes_ready === false ? '<span class="state-tag review">Writing minutes</span>' : ''}</a>`).join('')}</div>`
      : `<div class="list-card"><div class="empty-row">No meetings yet. Record one in MeetCue.</div></div>`}
    ${status.error ? `<p class="quiet-note">${esc(status.error)}</p>` : ''}`;
  return null;
}

export async function renderMeeting(route, main, current) {
  setTop({ crumb:`<a href="${href.page('meetcue')}">MeetCue</a>`, title:'Meeting', find:false });
  main.innerHTML = '<div class="scroll-area"><div class="page-wrap enter"><div class="loading">Loading</div></div></div>';
  const said = await cloudJson(`/api/v1/meetcue/meetings/${encodeURIComponent(route.id)}`);
  if (!current()) return null;
  const m = said?.meeting || {};
  setTop({ crumb:`<a href="${href.page('meetcue')}">MeetCue</a>`, title:esc(m.title || 'Meeting'), find:false });
  const actions = said?.actions || [];
  $('.page-wrap', main).innerHTML = `<article class="doc-view markdown">${said?.markdown ? markdown(said.markdown) : '<p class="hint">The minutes are not ready yet.</p>'}</article>
    ${actions.length ? `<div class="action-bar"><h2 class="action-bar-title">Actions</h2></div><div class="list-card">${actions.map(a => `<div class="simple-row"><div class="simple-row-main"><b>${esc(a.task || '')}</b><span>${esc([a.owner, a.due].filter(Boolean).join(' · '))}</span></div></div>`).join('')}</div>` : ''}`;
  return null;
}

// ---------- moves ----------
export const acts = {
  'hide-hint':() => { prefs.set('guestHintHidden', true); $('#guestHint')?.remove(); },
  'home-filter':async el => {
    const filter = el.dataset.f;
    const fromKeyboard = el.matches(':focus-visible');
    prefs.set('homeFilter', filter);
    await route();
    if (fromKeyboard && ui.route.name === 'home') $(`[data-f="${filter}"]`)?.focus();
  },
  'open-drawer-projects':() => {
    if (ui.compact) { setDrawer(true, { projects:true }); return; }
    $('.rail-head')?.scrollIntoView({ block:'start', behavior:'smooth' });
  },
  'open-any-canvas':el => {
    const c = shownCanvases[Number(el.dataset.i)];
    if (!c) return;
    if (c.kind === 'library') return openCanvas('', '', { cloudId:c.id });
    if (c.kind === 'my' && !projectByRef(c.ref)) {
      location.href = `canvas/index.html?cloudProject=${MY}&path=${encodeURIComponent(c.path)}&back=${encodeURIComponent(location.hash || '#/')}`;
      return;
    }
    return openCanvas(c.ref, c.path);
  },
  'new-note':async () => {
    const title = await askText({ title:'New note', label:'Title', action:'Create', placeholder:'Lecture 3 notes' });
    if (!title) return;
    const ref = await quickCanvasProject();
    const base = slugify(title, 'note');
    const state = await loadProject(ref, { force:true });
    let path = `docs/notes/${base}.md`, n = 2;
    while (state.docs.some(d => d.path === path)) path = `docs/notes/${base}-${n++}.md`;
    await writeProjectText(ref, path, `# ${title}\n\n`);
    go(`${href.doc(ref, path)}?edit=1`);
  },
  'open-cloud-note':async el => {
    const id = el.dataset.id;
    const card = openSheet(`${sheetHead('Note')}<div class="sh-body"><div class="loading">Loading</div></div>`, { wide:true, label:'Note' });
    try {
      const full = await cloudJson(`/api/v1/notes/${encodeURIComponent(id)}`);
      const note = full?.entry?.note || full?.note || cloudNotes.find(n => n.id === id)?.entry?.note || {};
      if (!card.isConnected) return;
      card.innerHTML = `${sheetHead(esc(note.title || 'Note'), esc(note.category?.label || ''))}<div class="sh-body markdown note-reader">${markdown(blocksText(note)) || '<p class="hint">This note is a card. Open it on a Canvas to see it in full.</p>'}</div>`;
    } catch (error) { if (card.isConnected) $('.sh-body', card).innerHTML = `<p>${esc(error.message)}</p>`; }
  },
};
