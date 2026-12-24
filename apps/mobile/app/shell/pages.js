// The project pages: Lines · Canvases · Pages · Files · Memory (· Orchestrator on a Mac project), a page (Markdown or
// HTML), a file, and Find.
import { $, $$, esc, ic, toast, timeAgo, bytes, plural, markdown, plain, debounce, typesetMath, slugify } from './util.js';
import { ui, href, go, setTop, openCanvas, askText, confirmSheet, menuSheet, popover, closePopover, renderRail, quickNewCanvas } from './app.js';
import { store, projectByRef, loadProject, cachedProject, railView, isLocal, markProjectSeen, readProjectFile, projectFileUrl, writeProjectText,
  importIntoProject, removeProjectFile, shareCloudProject, findInProject, memoryText, loadProjects, renameProject, deleteLocalProject } from './data.js';
import { renderLine, composerHTML, wireComposer, lineUi } from './line.js';
import { renderHome, renderCanvases, renderNotes, renderMeetcue, renderMeeting, lineRowHTML, newCanvasTile } from './home.js';
import { renderPlan, renderSettings, newProjectSheet, signInSheet, keepInCloudSheet } from './account.js';
import { native, isNative } from '../shared/native.js';
import { fs } from '../shared/fs.js';

const TABS = [
  { id:'lines', label:'Lines' },
  { id:'canvases', label:'Canvases' },
  { id:'docs', label:'Pages' },
  { id:'files', label:'Files' },
  { id:'memory', label:'Memory' },
  { id:'orchestrator', label:'Orchestrator', mac:true },
];

export async function renderPage(route, main, current) {
  if (route.name === 'home') return renderHome(main, current);
  if (route.name === 'canvases') return renderCanvases(main, current);
  if (route.name === 'notes') return renderNotes(main, current);
  if (route.name === 'meetcue') return renderMeetcue(main, current);
  if (route.name === 'meeting') return renderMeeting(route, main, current);
  if (route.name === 'project') return renderProject(route, main, current);
  if (route.name === 'line') return renderLine(route, main, current);
  if (route.name === 'doc') return renderDoc(route, main, current);
  if (route.name === 'file') return renderFile(route, main, current);
  if (route.name === 'plan') return renderPlan(main, current);
  if (route.name === 'settings') return renderSettings(main, current);
  if (route.name === 'new') {
    go('#/', { replace:true });
    setTimeout(() => newProjectSheet(), 60);
    return null;
  }
  if (route.name === 'signin') {
    // From the Canvas: sign in here, then return to it. Only a page of this app is a place to return to.
    const back = /^(capacitor|https?):\/\/[^/]+\/canvas\/index\.html\?/.test(route.back) && new URL(route.back).origin === location.origin ? route.back : '';
    const cleanup = await renderHome(main, current);
    signInSheet({ reason:'For Canvas AI with every model, and Cloud', done:() => { if (back) location.href = back; } });
    return cleanup;
  }
  go('#/', { replace:true });
  return null;
}

// ---------- a project ----------
const whereLabel = p => p.group === 'ipad' ? (p.kind === 'icloud' ? 'iCloud Drive' : 'On this iPad') : p.group === 'mac' ? 'On my Mac' : 'In Cloud';

function groupLines(lines) {
  const needs = lines.filter(l => l.state === 'wait' || l.state === 'review');
  const working = lines.filter(l => l.state === 'run');
  const rest = lines.filter(l => !needs.includes(l) && !working.includes(l));
  return { needs, working, rest };
}
function linesList(p, lines) {
  if (!lines.length) {
    return `<section class="card"><p class="card-empty">${p.group === 'ipad' ? 'Write a note below. It stays on this iPad, free and offline.' : 'Ask below to start a line.'}</p></section>`;
  }
  const rows = list => list.map(l => lineRowHTML({ ...l, ref:p.ref, project:p }, { showProject:false })).join('');
  const block = (label, list) => list.length ? `<section class="card"><div class="card-head"><h2>${label}</h2><span class="count-badge">${list.length}</span></div><div class="card-rows">${rows(list)}</div></section>` : '';
  const { needs, working, rest } = groupLines(lines);
  return `${needs.length && working.length ? `<div class="home-pair">${block('Needs you', needs)}${block('Working', working)}</div>` : `${block('Needs you', needs)}${block('Working', working)}`}${block(needs.length || working.length ? 'Recent' : 'Lines', rest)}`;
}

async function renderProject(route, main, current) {
  const p = projectByRef(route.ref) || (await loadProjects(), projectByRef(route.ref));
  if (!p) throw Object.assign(new Error('It may have been deleted or moved.'), { code:'gone' });
  const tabs = TABS.filter(t => !t.mac || p.kind === 'mac');
  const tab = tabs.some(t => t.id === route.tab) ? route.tab : 'lines';
  const counts = st => st && !st.provisional ? { canvases:st.canvases.length, docs:st.docs.length, files:st.files.length } : {};
  const top = st => setTop({ title:esc(p.name), tabs:tabs.map(t => ({ label:t.label, href:href.project(p.ref, t.id === 'lines' ? '' : t.id), current:t.id === tab, count:counts(st)[t.id] })),
    right:`<button class="tb-action" data-act="project-menu" aria-label="Project actions" data-ref="${esc(p.ref)}">More</button>` });
  if (lineUi.ref !== p.ref) lineUi.mode = '';
  lineUi.ref = p.ref; lineUi.line = null; lineUi.attachments = [];
  const known = cachedProject(p.ref);
  let topCounts = '';
  const paint = state => {
    if (!current()) return;
    const sig = JSON.stringify(counts(state));
    if (sig !== topCounts) { topCounts = sig; top(state); }
    const scroll = $('.scroll-area', main)?.scrollTop || 0;
    const draft = $('#askInput', main)?.value || '';
    main.innerHTML = `
      <div class="scroll-area"><div class="page-wrap" id="tabBody">${state ? tabBody(p, state, tab) : '<div class="loading">Loading</div>'}</div></div>
      ${tab === 'lines' ? composerHTML(p, null) : ''}`;
    $('.scroll-area', main).scrollTop = scroll;
    if (tab === 'lines') wireComposer(main, draft);
    wireTab(main, p, tab, state);
    renderRail();
  };
  paint(known || (p.group !== 'ipad' ? { lines:railView(p), canvases:[], docs:[], files:[], memory:{ exists:false }, provisional:true } : null));
  const load = async force => {
    try {
      const state = await loadProject(p.ref, { force });
      markProjectSeen(p.ref, state.lines);
      if (current() && !(document.activeElement && main.contains(document.activeElement) && document.activeElement.matches('input,textarea'))) paint(state);
    } catch (error) {
      if (!current()) return;
      const body = $('#tabBody', main);
      if (body) body.innerHTML = `<div class="list-card"><div class="empty-row">${esc(error.message)}</div></div>`;
    }
  };
  await load(true);
  // Lines move while agents work: look again every few seconds on Cloud and Mac projects.
  const timer = setInterval(() => { if (!document.hidden && p.group !== 'ipad') load(true); }, 8000);
  return () => clearInterval(timer);
}

function tabBody(p, state, tab) {
  if (tab === 'canvases') return canvasesTab(p, state);
  if (tab === 'docs') return docsTab(p, state);
  if (tab === 'files') return filesTab(p, state);
  if (tab === 'memory') return `<div class="action-bar"><h2 class="action-bar-title">Project memory</h2><a class="btn soft" href="${href.doc(p.ref, 'MEMORY.md')}?edit=1">${ic('edit', 16)}Edit</a></div><div id="memoryBody" class="memory-box"><div class="loading">Loading</div></div>`;
  if (tab === 'orchestrator') return orchestratorTab(p, state);
  const pics = state.canvases.slice(0, 3);
  return `<div class="canvas-grid is-strip">${newCanvasTile(p.ref).replace('data-act="quick-canvas"', 'data-act="new-canvas"')}${pics.map(c => canvasCard(p, c)).join('')}</div>
    ${linesList(p, state.lines)}
    ${p.group === 'ipad' ? keepRow(p) : ''}`;
}

// The one place a local project offers Cloud: a quiet row, never a card that repeats.
function keepRow(p) {
  if (p.keptIn) return `<div class="quiet-cloud-row"><div class="quiet-cloud-copy"><b>Kept in Cloud</b></div><a class="btn" href="${href.project(`cloud:${p.keptIn.key}`)}">${ic('cloud-check', 16)}Open Cloud copy</a></div>`;
  return `<div class="quiet-cloud-row"><div class="quiet-cloud-copy"><span>Cloud agents keep working while your iPad sleeps.</span></div><button class="btn" data-act="keep-in-cloud" data-ref="${esc(p.ref)}">${ic('cloud', 16)}Keep in Cloud</button></div>`;
}

function canvasCard(p, c) {
  const folder = c.path.split('/').length > 3 ? c.path.split('/').slice(1, -1).join(' › ') : '';
  return `<button class="canvas-card" data-act="open-canvas" data-ref="${esc(p.ref)}" data-path="${esc(c.path)}">
    <div class="canvas-preview" data-thumb="${esc(c.path)}"></div>
    <div class="canvas-meta"><b>${esc(c.name)}</b><span>${esc([timeAgo(c.mtime), folder].filter(Boolean).join(' · '))}</span></div>
  </button>`;
}
function canvasesTab(p, state) {
  return `<div class="canvas-grid">${newCanvasTile(p.ref).replace('data-act="quick-canvas"', 'data-act="new-canvas"')}${state.canvases.map(c => canvasCard(p, c)).join('')}</div>`;
}

function docsTab(p, state) {
  return `<div class="action-bar">
      <div class="action-bar-btns"><button class="btn soft" data-act="new-doc" data-ref="${esc(p.ref)}">${ic('plus', 16)}New page</button></div></div>
    <div class="list-card">${state.docs.length ? state.docs.map(d => `<a class="simple-row" href="${href.doc(p.ref, d.path)}">
      <span class="row-ic">${ic(d.html ? 'globe' : /^docs\/notes\//.test(d.path) ? 'note' : 'doc', 17)}</span>
      <div class="simple-row-main"><b>${esc(d.name)}</b><span>${esc([d.html ? 'HTML page' : /^docs\/notes\//.test(d.path) ? 'Note' : 'Page', timeAgo(d.mtime), bytes(d.size)].filter(Boolean).join(' · '))}</span>
      <span class="row-snippet" data-snippet="${d.html ? '' : esc(d.path)}"></span></div></a>`).join('')
      : '<div class="empty-row">No pages yet.</div>'}</div>`;
}

const extOf = path => (path.split('.').pop() || '').slice(0, 4).toUpperCase();
function filesTab(p, state) {
  return `<div class="action-bar">
      <div class="action-bar-btns"><button class="btn soft" data-act="import-files" data-ref="${esc(p.ref)}">${ic('plus', 16)}Add files</button>${p.group === 'ipad' && isNative ? `<button class="btn soft" data-act="show-in-files" data-ref="${esc(p.ref)}">${ic('folder', 16)}Files app</button>` : ''}</div></div>
    <div class="list-card">${state.files.length ? state.files.slice(0, 400).map(f => `<a class="simple-row" href="${href.file(p.ref, f.path)}">
      <span class="row-ic file-ic">${ic(/\.(png|jpe?g|gif|webp|heic)$/i.test(f.path) ? 'image' : 'file', 17)}<span class="file-ext">${esc(extOf(f.path))}</span></span>
      <div class="simple-row-main"><b>${esc(f.path.split('/').pop())}</b><span>${esc([f.path.split('/').slice(1, -1).join(' › ') || 'files', bytes(f.size), timeAgo(f.mtime)].filter(Boolean).join(' · '))}</span></div></a>`).join('')
      : '<div class="empty-row">No files yet. Add PDFs, pictures or documents, or share them to PenEcho from any app.</div>'}</div>`;
}

function orchestratorTab(p, state) {
  const jobs = state.lines.filter(l => l.raw?.orchestratorRef || (l.raw?.parts || []).length || l.raw?.partList?.length);
  const mac = store.computers.find(c => Array.isArray(c.projects) && c.projects.includes(p.key)) || store.computers[0];
  const online = mac?.online || mac?.seenAt && Date.now() - mac.seenAt < 120000;
  const subs = l => (l.raw?.partList || l.raw?.parts || []).map(x => typeof x === 'string' ? state.lines.find(y => y.id === x) || { id:x, title:x, state:'done' } : state.lines.find(y => y.id === (x.slug || x.line || x.id)) || { id:x.slug || x.line || x.id, title:x.title || x.task || x.slug, state:x.status === 'working' ? 'run' : 'done' });
  const tag = l => l.state === 'run' ? '<span class="state-tag run"><span class="calm-dot" aria-hidden="true"></span>Working</span>' : l.state === 'wait' ? '<span class="state-tag wait">Needs you</span>' : l.state === 'review' ? '<span class="state-tag review">To review</span>' : '<span class="line-time">Done</span>';
  return `<div class="action-bar"><h2 class="action-bar-title">${esc(mac?.name || 'Your Mac')}${online ? ' · Connected' : ''} · 0 credits</h2></div>
    ${jobs.length ? jobs.map(l => `<a class="orch-card" href="${href.line(p.ref, l.id)}"><div class="orch-head"><b>${esc(l.title)}</b>${tag(l)}</div>
      ${subs(l).length ? `<div class="subline-list">${subs(l).slice(0, 10).map(s => `<div class="subline-item"><span>${esc(s.title)}</span>${tag(s)}</div>`).join('')}</div>` : ''}</a>`).join('')
      : '<div class="list-card"><div class="empty-row">No Orchestrator jobs in this project. Start one in PenEcho on your Mac.</div></div>'}`;
}

function wireTab(main, p, tab, state) {
  if (!state || state.provisional) return;
  if (tab === 'memory') fillMemory(p);
  if (tab === 'docs') fillSnippets(main, p);
  if (tab === 'canvases' || tab === 'lines') fillThumbs(main, p, state);
}

async function fillMemory(p) {
  const text = await memoryText(p.ref);
  const el = $('#memoryBody');
  if (!el) return;
  el.innerHTML = `<div class="markdown memory-md">${text.trim() ? markdown(text) : '<p class="hint">Nothing remembered yet.</p>'}</div>`;
  typesetMath(el);
}
async function fillSnippets(main, p) {
  for (const el of $$('[data-snippet]', main).filter(x => x.dataset.snippet).slice(0, 24)) {
    readProjectFile(p.ref, el.dataset.snippet).then(text => { if (el.isConnected) el.textContent = plain(text.replace(/^---[\s\S]*?---/, '').replace(/^#\s.*$/m, ''), 140); }).catch(() => {});
  }
}
// A canvas's picture is the .png the Canvas saves beside it (drawing.penecho.json → drawing.png).
const thumbUrls = new Map();
async function fillThumbs(main, p, state) {
  const pngs = new Set([...(state.files || []).map(f => f.path), ...((state.raw?.pictures || []).map(x => x.path))]);
  const pictureOf = path => {
    const fromState = (state.raw?.pictures || []).find(x => x.source === path)?.path;
    if (fromState) return fromState;
    const png = path.replace(/\.penecho\.json$/i, '.png');
    return pngs.has(png) ? png : null;
  };
  for (const el of $$('[data-thumb]', main).slice(0, 24)) {
    const pic = pictureOf(el.dataset.thumb);
    if (!pic) continue;
    const key = `${p.ref}|${pic}`;
    const show = url => { if (el.isConnected && url) el.innerHTML = `<img src="${esc(url)}" alt="" loading="lazy">`; };
    if (thumbUrls.has(key)) { show(thumbUrls.get(key)); continue; }
    projectFileUrl(p.ref, pic).then(url => { thumbUrls.set(key, url); show(url); }).catch(() => {});
  }
}

// ---------- a page: Markdown (read, edit, save) or HTML (sandboxed preview, edit source) ----------
async function renderDoc(route, main, current) {
  const p = projectByRef(route.ref);
  if (!p) throw Object.assign(new Error('It may have been deleted or moved.'), { code:'gone' });
  const html = /\.html?$/i.test(route.path);
  const name = route.path === 'MEMORY.md' ? 'Memory' : route.path.split('/').pop().replace(/\.(md|html?)$/i, '').replace(/[-_]+/g, ' ');
  setTop({ crumb:`<a href="${href.project(p.ref, route.path === 'MEMORY.md' ? 'memory' : 'docs')}">${esc(p.name)}</a>`, title:esc(name),
    right:`<button class="tb-action" data-act="doc-edit">${ic('edit', 16)}<span class="tb-label">Edit</span></button>` });
  main.innerHTML = `<div class="scroll-area"><div class="page-wrap doc-page"><div class="loading">Loading</div></div></div>`;
  let text = '';
  try { text = await readProjectFile(p.ref, route.path); } catch (error) { if (!/no longer|not found/i.test(error.message)) throw error; }
  if (!current()) return null;
  const page = $('.doc-page', main);
  const view = () => {
    if (html) {
      page.innerHTML = `<iframe class="html-preview" sandbox="" referrerpolicy="no-referrer" title="${esc(name)}"></iframe>`;
      $('iframe', page).srcdoc = text || '<p style="font:15px -apple-system,sans-serif;color:#64748b">Empty page.</p>';
    } else {
      page.innerHTML = `<article class="doc-view markdown">${text.trim() ? markdown(text) : '<p class="hint">Empty. Tap Edit to write.</p>'}</article>`;
      wireLinks(page, p); typesetMath(page);
    }
  };
  ACT_DOC.edit = () => {
    page.innerHTML = `<form class="doc-edit"><textarea id="docText" spellcheck="${html ? 'false' : 'true'}" autocapitalize="sentences" aria-label="${esc(name)}">${esc(text)}</textarea>
      <div class="doc-edit-bar"><button type="button" class="btn ghost" data-act="doc-cancel">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`;
    const area = $('#docText', page);
    area.focus();
    $('form', page).addEventListener('submit', async e => {
      e.preventDefault();
      try { await writeProjectText(p.ref, route.path, area.value); text = area.value; toast('Saved'); view(); }
      catch (error) { toast(error.message); }
    });
  };
  ACT_DOC.cancel = view;
  if (/[?&]edit=1/.test(location.hash)) ACT_DOC.edit(); else view();
  return () => { ACT_DOC.edit = null; ACT_DOC.cancel = null; };
}
const ACT_DOC = { edit:null, cancel:null };

function wireLinks(root, p) {
  for (const a of $$('a[data-md-link]', root)) {
    const target = a.dataset.mdLink;
    if (/^https?:/.test(target)) { a.target = '_blank'; a.rel = 'noopener'; continue; }
    const clean = target.replace(/^(\.\.\/)+/, '').replace(/^\.\//, '').split('#')[0];
    a.href = /\.penecho\.json$/i.test(clean) ? '#' : /\.(md|html?)$/i.test(clean) ? href.doc(p.ref, clean) : href.file(p.ref, clean);
    if (/\.penecho\.json$/i.test(clean)) a.addEventListener('click', e => { e.preventDefault(); openCanvas(p.ref, clean); });
  }
}
export { wireLinks };

// ---------- a file: picture, PDF or text ----------
async function renderFile(route, main, current) {
  const p = projectByRef(route.ref);
  if (!p) throw Object.assign(new Error('It may have been deleted or moved.'), { code:'gone' });
  const name = route.path.split('/').pop();
  setTop({ crumb:`<a href="${href.project(p.ref, 'files')}">${esc(p.name)}</a>`, title:esc(name), right:`<button class="tb-action" data-act="file-share" data-ref="${esc(p.ref)}" data-path="${esc(route.path)}">${ic('share', 16)}<span class="tb-label">Share</span></button>` });
  main.innerHTML = `<div class="scroll-area"><div class="page-wrap file-page"><div class="loading">Loading</div></div></div>`;
  const page = $('.file-page', main);
  const actions = `<div class="file-actions">${p.group === 'ipad' ? `<button class="btn soft" data-act="file-export" data-ref="${esc(p.ref)}" data-path="${esc(route.path)}">${ic('download', 16)}Save to Files</button>` : ''}
    <button class="btn soft" data-act="file-delete" data-ref="${esc(p.ref)}" data-path="${esc(route.path)}">${ic('trash', 16)}Delete</button></div>`;
  if (/\.(png|jpe?g|gif|webp|svg|heic)$/i.test(name)) {
    const url = await projectFileUrl(p.ref, route.path);
    if (current()) page.innerHTML = `<figure class="file-figure"><img src="${esc(url)}" alt="${esc(name)}"></figure>${actions}`;
  } else if (/\.pdf$/i.test(name)) {
    const url = await projectFileUrl(p.ref, route.path);
    if (current()) page.innerHTML = `<iframe class="file-pdf" src="${esc(url)}" title="${esc(name)}"></iframe>${actions}`;
  } else if (/\.html?$/i.test(name)) {
    const text = await readProjectFile(p.ref, route.path);
    if (current()) { page.innerHTML = `<iframe class="html-preview" sandbox="" referrerpolicy="no-referrer" title="${esc(name)}"></iframe>${actions}`; $('iframe', page).srcdoc = text; }
  } else if (/\.(md|txt|json|csv|js|ts|css|py|ya?ml|xml)$/i.test(name)) {
    const text = await readProjectFile(p.ref, route.path);
    if (current()) page.innerHTML = `${/\.md$/i.test(name) ? `<article class="doc-view markdown">${markdown(text)}</article>` : `<pre class="file-text">${esc(text.slice(0, 400000))}</pre>`}${actions}`;
  } else if (current()) {
    page.innerHTML = `<div class="list-card"><div class="empty-row">This kind of file opens in another app. Use Share.</div></div>${actions}`;
  }
  return null;
}

// ---------- Find ----------
export function openSearch() {
  const ref = ui.route.ref;
  const pop = popover(`<div class="search-field">${ic('search', 17)}<input type="search" id="findInput" aria-label="Find" placeholder="${ref ? 'Find in this project' : 'Find a project or line'}" autocomplete="off" enterkeyhint="search"><button class="search-close" data-act="close-search" aria-label="Close">${ic('close', 16)}</button></div><div class="search-results" id="findResults"></div>`, 'search-pop');
  const input = $('#findInput', pop), results = $('#findResults', pop);
  pop.setAttribute('role', 'search');
  results.setAttribute('aria-live', 'polite');
  const iconFor = { line:'lines', canvas:'canvas', doc:'doc', file:'file', project:'folder' };
  const show = hits => {
    results.innerHTML = hits.length ? hits.map((h, i) => `<button class="search-item" data-i="${i}"><span class="si-ic">${ic(iconFor[h.kind] || 'file', 16)}</span><span class="si-copy"><b>${esc(h.title)}</b><span>${esc(plain(h.sub, 90))}</span></span></button>`).join('')
      : input.value.trim() ? '<div class="search-empty">Nothing found.</div>' : '';
    $$('.search-item', results).forEach(b => b.addEventListener('click', () => {
      const h = hits[Number(b.dataset.i)];
      closePopover();
      const at = h.ref || ref;
      if (h.kind === 'project') go(href.project(h.ref));
      else if (h.kind === 'line') go(href.line(at, h.line?.id || h.remote?.slug || h.remote?.line));
      else if (h.kind === 'canvas') openCanvas(at, h.item.path);
      else if (h.kind === 'doc') go(href.doc(at, h.item?.path || h.remote?.path));
      else go(href.file(at, h.item.path));
    }));
  };
  const find = debounce(async () => {
    const q = input.value.trim().toLowerCase();
    if (!q) { show([]); return; }
    const projects = store.projects.filter(x => x.system !== 'my-canvases' && x.name.toLowerCase().includes(q)).map(x => ({ kind:'project', title:x.name, sub:whereLabel(x), ref:x.ref }));
    let inside = [];
    if (ref) { try { inside = await findInProject(ref, q); } catch { inside = []; } }
    else {
      for (const x of store.projects.filter(y => y.group !== 'ipad')) for (const l of railView(x)) if (l.title.toLowerCase().includes(q)) inside.push({ kind:'line', title:l.title, sub:x.name, line:l, ref:x.ref });
      for (const x of store.projects.filter(y => y.group === 'ipad')) {
        try { for (const h of await findInProject(x.ref, q)) inside.push({ ...h, ref:x.ref, sub:`${x.name} · ${h.sub || ''}` }); } catch { /* Skipped. */ }
      }
    }
    if (input.value.trim().toLowerCase() === q) show([...inside, ...projects].slice(0, 40));
  }, 220);
  input.addEventListener('input', find);
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' && $('.search-item', results)) {
      e.preventDefault();
      $('.search-item', results).focus();
    }
  });
  input.focus();
}

// ---------- the moves on these pages ----------
export const acts = {
  'close-search':() => closePopover(),
  'focus-ask':() => { const input = $('#askInput'); if (input) { input.focus(); input.scrollIntoView({ block:'nearest' }); } },
  'new-canvas':async el => {
    const ref = el.dataset.ref;
    if (!isLocal(ref)) {
      // A Cloud or Mac project's Canvas starts as a file the Canvas fills; named first.
      const name = await askText({ title:'New canvas', label:'Name', value:'Canvas', action:'Create' });
      if (!name) return;
      const { newCanvasPath } = await import('./data.js');
      const { path } = await newCanvasPath(ref, name);
      return openCanvas(ref, path, { create:true });
    }
    return quickNewCanvas(ref);
  },
  'open-canvas':el => openCanvas(el.dataset.ref, el.dataset.path, { line:el.dataset.line || '' }),
  'keep-in-cloud':el => keepInCloudSheet(el.dataset.ref),
  'new-doc':async el => {
    const ref = el.dataset.ref;
    const name = await askText({ title:'New page', label:'Name', action:'Create', placeholder:'Chapter 4 summary' });
    if (!name) return;
    const state = await loadProject(ref, { force:true });
    const base = slugify(name, 'page');
    let path = `docs/${base}.md`, n = 2;
    while (state.docs.some(d => d.path === path)) path = `docs/${base}-${n++}.md`;
    await writeProjectText(ref, path, `# ${name}\n\n`);
    go(`${href.doc(ref, path)}?edit=1`);
  },
  'doc-edit':() => ACT_DOC.edit?.(),
  'doc-cancel':() => ACT_DOC.cancel?.(),
  'import-files':async el => {
    const ref = el.dataset.ref;
    const { files = [] } = await native.pickFiles({ types:['any'], multiple:true });
    if (!files.length) return;
    toast(`Adding ${plural(files.length, 'file')}`);
    await importIntoProject(ref, files);
    toast('Added');
    go(href.project(ref, 'files'), { replace:true });
  },
  'show-in-files':el => { const p = projectByRef(el.dataset.ref); return native.openInFiles({ root:p.root, path:p.folder }); },
  'file-share':async el => {
    const p = projectByRef(el.dataset.ref), path = el.dataset.path;
    if (isLocal(p.ref)) return native.share({ paths:[{ root:p.root, path:`${p.folder}/${path}` }] });
    const url = await projectFileUrl(p.ref, path);
    if (isNative) {
      const blob = await (await fetch(url)).blob();
      const target = `exports/${path.split('/').pop()}`;
      const { blobBase64 } = await import('../shared/native.js');
      await fs.write('cache', target, await blobBase64(blob), { as:'base64' });
      return native.share({ paths:[{ root:'cache', path:target }] });
    }
    window.open(url, '_blank');
  },
  'file-export':el => { const p = projectByRef(el.dataset.ref); return native.exportFile({ root:p.root, path:`${p.folder}/${el.dataset.path}` }); },
  'file-delete':async el => {
    const ref = el.dataset.ref, path = el.dataset.path;
    if (!(await confirmSheet({ title:'Delete this file?', body:`<p><b>${esc(path.split('/').pop())}</b> ${isLocal(ref) ? 'is removed from this iPad.' : 'goes to the project’s Trash in Cloud.'}</p>`, action:'Delete', danger:true }))) return;
    await removeProjectFile(ref, path);
    toast('Deleted');
    go(href.project(ref, 'files'), { replace:true });
  },
  'project-menu':el => projectMenu(el.dataset.ref),
};

async function projectMenu(ref) {
  const p = projectByRef(ref);
  const items = [
    { id:'rename', label:'Rename', icon:'edit' },
    p.group === 'ipad' && isNative ? { id:'files', label:'Show in Files', icon:'folder' } : null,
    p.group === 'ipad' && !p.keptIn ? { id:'keep', label:'Keep in Cloud', icon:'cloud' } : null,
    p.group === 'cloud' && !p.system ? { id:'share', label:'Share a read-only link', icon:'share' } : null,
    p.group !== 'ipad' ? { id:'web', label:'Open on penecho.ai', icon:'external' } : null,
    p.group === 'ipad' ? { sep:true } : null,
    p.group === 'ipad' ? { id:'delete', label:'Delete from this iPad', icon:'trash', danger:true } : null,
  ].filter(Boolean);
  const m = await menuSheet(esc(p.name), items, whereLabel(p));
  try {
    if (m === 'rename') { const name = await askText({ title:'Rename project', label:'Name', value:p.name }); if (name) { await renameProject(ref, name); renderRail(); go(href.project(ref), { replace:true }); } }
    if (m === 'files') await native.openInFiles({ root:p.root, path:p.folder });
    if (m === 'share') {
      const { url, expiresAt } = await shareCloudProject(ref);
      await native.share({ url, text:`${p.name} on PenEcho` });
      toast(expiresAt ? `Link works until ${new Date(expiresAt).toLocaleDateString()}` : 'Link shared');
    }
    if (m === 'keep') keepInCloudSheet(ref);
    if (m === 'web') window.open(`https://penecho.ai/lines/${encodeURIComponent(p.key)}`, '_blank');
    if (m === 'delete') {
      if (!(await confirmSheet({ title:`Delete ${esc(p.name)}?`, body:`<p>Its lines, canvases, pages and files are removed from this iPad${p.kind === 'icloud' ? ' and iCloud Drive' : ''}. ${p.keptIn ? 'Its Cloud copy stays.' : 'This cannot be undone.'}</p>`, action:'Delete', danger:true }))) return;
      await deleteLocalProject(ref);
      go('#/', { replace:true });
    }
  } catch (error) { toast(error.message); }
}
