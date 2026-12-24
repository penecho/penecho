// What stays on the screen between two pages.
// ---------- The sidebar between pages ----------
// Opening a Canvas, or a project from beside one, loads another page. The sidebar is kept for this tab and drawn again the
// moment the next page starts, scrolled where it was, so it stays in place instead of going blank while the projects are read.
// Until that page has read them it is only a picture of the sidebar: nothing in it can be clicked.
const RAIL_KEPT_KEY = 'penecho-lines-rail-kept';
// The panel beside a Canvas has a rail of its own that nobody sees: it neither keeps nor shows one.
const railKeeps = () => !EMBED || EMBED.rail;
let railKeepTimer = 0, railPictureOnly = false;
function keepRailSoon() { clearTimeout(railKeepTimer); railKeepTimer = setTimeout(keepRail, 400); }
function keepRail() {
  const list = $('#railList');
  if (!railKeeps() || !list || $('#rail')?.inert) return;
  const part = id => { const el = $(`#${id}`); return el ? { html:el.innerHTML, h:el.dataset.h || '' } : null; };
  try { sessionStorage.setItem(RAIL_KEPT_KEY, JSON.stringify({ v:1, mine:part('railMine'), acct:part('railAccount'), list:list.innerHTML, top:list.scrollTop })); } catch { /* The next page draws its sidebar once it has read the projects. */ }
  if (typeof saveWarmRail === 'function') saveWarmRail();
}
function showKeptRail() {
  const rail = $('#rail'), list = $('#railList');
  if (!railKeeps() || !rail || !list) return false;
  let kept = null;
  try { kept = JSON.parse(sessionStorage.getItem(RAIL_KEPT_KEY) || 'null'); } catch { return false; }
  if (kept?.v !== 1 || typeof kept.list !== 'string') return false;
  for (const [id, part] of [['railMine', kept.mine], ['railAccount', kept.acct]]) {
    const el = $(`#${id}`);
    if (el && typeof part?.html === 'string') { el.innerHTML = part.html; el.dataset.h = part.h || ''; }
  }
  list.innerHTML = kept.list;
  // The project and line this page opens on are the lit ones, not the ones the last page had.
  let parts = [];
  try { parts = location.hash.slice(1).split('/').map(decodeURIComponent); } catch { /* Lit as it was. */ }
  const id = EMBED?.rail ? EMBED.project : parts[0], line = EMBED?.rail ? EMBED.line : parts[1] === 'line' ? parts[2] || '' : '';
  const isNew = !EMBED?.rail && location.hash === '#new';
  const isStart = !EMBED?.rail && (location.hash === '#start' || location.hash.startsWith('#start/'));
  const newBtn = $('.rail-new', list);
  if (newBtn) { newBtn.classList.toggle('on', isNew); if (isNew) newBtn.setAttribute('aria-current', 'page'); else newBtn.removeAttribute('aria-current'); }
  if (isNew || isStart || (id && $$('.rail-row[data-p]', list).some(row => row.dataset.p === id))) {
    for (const row of $$('.rail-row', list)) { const on = !isNew && !isStart && row.dataset.p === id; row.classList.toggle('on', on); row.closest('.rail-item')?.classList.toggle('is-home', on && !line); if (on) row.setAttribute('aria-current', 'page'); else row.removeAttribute('aria-current'); }
    for (const row of $$('.rail-line', list)) { const on = !isNew && !isStart && Boolean(line) && row.dataset.p === id && row.dataset.line === line; row.classList.toggle('on', on); if (on) row.setAttribute('aria-current', 'page'); else row.removeAttribute('aria-current'); }
  }
  list.scrollTop = Number(kept.top) || 0;
  bindRailStickyHeaders(list);
  syncRailStickyHeaders(list);
  rail.inert = true;
  railPictureOnly = true;
  return true;
}
// The page beside it is kept too, for the place this tab left (PE-586). Coming back there from a Canvas, it shows at once as it was,
// as a picture, and the page draws itself over it as soon as it has read the project. Anywhere else waits for the project as before.
const PAGE_KEPT_KEY = 'penecho-lines-page-kept', PAGE_KEPT_MS = 30 * 60 * 1000;
// A kept snapshot outlives the document that created any blob: URLs, and a picture just edited on Canvas has not reconciled yet.
// Remove those images inside an inert template before saving or showing, leaving their sized container as a clean blank placeholder.
function sanitizeKeptTemplate(html, pending = null) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const root = tpl.content;
  for (const bar of root.querySelectorAll('#projbar')) bar.removeAttribute('data-projbar-sig');
  for (const offer of root.querySelectorAll('#examplesOffer')) { offer.hidden = true; offer.innerHTML = ''; offer.removeAttribute('data-sig'); }
  // The Canvas is not part of the picture: kept, its frame would load and open that Canvas a second time, with nobody holding it.
  for (const stage of root.querySelectorAll('#canvasStage')) { stage.replaceChildren(); stage.className = 'canvas-stage'; stage.hidden = true; stage.removeAttribute('inert'); }
  for (const img of [...root.querySelectorAll('img')]) {
    const src = img.getAttribute('src') || '';
    if (/^blob:/i.test(src)) {
      if (img.closest('.cmp-file-pic, .orch-file-pic, .pic-preview')) img.remove();
      else { img.removeAttribute('src'); img.classList.remove('is-loaded'); img.style.visibility = 'hidden'; }
    }
  }
  if (pending?.file) {
    for (const btn of root.querySelectorAll('[data-act="cmp-preview"], [data-act="orch-preview"]')) {
      if (btn.dataset.file === pending.file) btn.querySelectorAll('img').forEach(img => img.remove());
    }
  }
  if (pending?.ask?.path) {
    for (const btn of root.querySelectorAll('[data-act="preview-asset"]')) {
      if (btn.dataset.path === pending.ask.path) btn.querySelectorAll('img').forEach(img => img.remove());
    }
  }
  return tpl;
}
function keepPage() {
  const shell = $('.shell'), view = $('#view');
  if (EMBED || HOSTED || !shell || !view || shell.inert || view.classList.contains('view-wait') || S.newPage || S.quickStart) return;
  const all = [view, ...view.querySelectorAll('*')], tops = [];
  all.forEach((el, i) => { if (el.scrollTop) tops.push([i, el.scrollTop]); });
  const body = ['is-full', 'on-line'].filter(c => document.body.classList.contains(c));
  const html = typeof document.createElement === 'function' ? sanitizeKeptTemplate(shell.innerHTML).innerHTML : shell.innerHTML;
  try { sessionStorage.setItem(PAGE_KEPT_KEY, JSON.stringify({ v:2, hash:location.hash, at:Date.now(), html, body, tops })); }
  catch { try { sessionStorage.removeItem(PAGE_KEPT_KEY); } catch { /* The page draws itself when it has read the project. */ } }
}
function showKeptPage({ reloadLine = false } = {}) {
  const shell = $('.shell');
  if (EMBED || HOSTED || !shell) return false;
  let kept = null;
  try { kept = JSON.parse(sessionStorage.getItem(PAGE_KEPT_KEY) || 'null'); sessionStorage.removeItem(PAGE_KEPT_KEY); } catch { return false; }
  if (kept?.v !== 2 || typeof kept.html !== 'string' || !location.hash || kept.hash !== location.hash || !(Date.now() - kept.at < PAGE_KEPT_MS)) return false;
  const pending = typeof pendingDrawing === 'function' ? pendingDrawing() : null;
  if (typeof document.createElement === 'function') {
    const tpl = sanitizeKeptTemplate(kept.html, pending);
    shell.innerHTML = '';
    shell.append(tpl.content);
  } else {
    shell.innerHTML = kept.html;
  }
  if (typeof syncAttachmentImages === 'function') syncAttachmentImages(shell);
  shell.inert = true;
  for (const c of kept.body || []) document.body.classList.add(c);
  const view = $('#view'), all = view ? [view, ...view.querySelectorAll('*')] : [];
  const lineScroll = reloadLine ? $('#lpScroll', shell) : null;
  for (const [i, top] of kept.tops || []) if (all[i] && all[i] !== lineScroll) all[i].scrollTop = top;
  if (lineScroll) lineScroll.scrollTop = lineScroll.scrollHeight - lineScroll.clientHeight;
  return true;
}
// The page has read its projects and drawn them: the sidebar, and the page beside it, are its own again.
function railLive() { const rail = $('#rail'), shell = $('.shell'), list = $('#railList'); if (shell?.inert) shell.inert = false; if (rail?.inert) { rail.inert = false; keepRailSoon(); } if (list) { bindRailStickyHeaders(list); syncRailStickyHeaders(list); } }
// Warm sidebar cache across cold desktop launches (localStorage) + structured skeletons when truly cold.
const RAIL_WARM_KEY = 'penecho-lines-rail-warm-v1';
function saveWarmRail() {
  if (EMBED || HOSTED || !Array.isArray(S.projects) || !S.projects.length) return;
  try {
    const items = railOrder().slice(0, 20).map(p => ({ id:p.id, name:p.name, color:p.color || '#2563eb', pinned:Boolean(p.pinned) }));
    localStorage.setItem(RAIL_WARM_KEY, JSON.stringify({ v:1, cur:S.cur || '', items }));
  } catch { /* Private browsing still works without warm cache. */ }
}
function showWarmRail() {
  const rail = $('#rail'), list = $('#railList');
  if (EMBED || HOSTED || !rail || !list) return false;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(RAIL_WARM_KEY) || 'null'); } catch { return false; }
  if (saved?.v !== 1 || !Array.isArray(saved.items) || !saved.items.length) return false;
  const rows = saved.items.map(p => `<div class="rail-project" data-project="${esc(p.id)}"><div class="rail-item has-fold"><button type="button" class="rail-row${p.id === saved.cur ? ' on' : ''}" data-p="${esc(p.id)}" tabindex="-1">${glyph(p, 22)}<span class="rail-folder" aria-hidden="true">${ic('files', 16)}</span><span class="rail-name">${esc(p.name)}</span></button><span class="rail-fold" aria-hidden="true">${ic('down', 12)}</span></div></div>`).join('');
  list.innerHTML = railProjectsSectionHTML(rows);
  bindRailStickyHeaders(list);
  syncRailStickyHeaders(list);
  rail.inert = true;
  railPictureOnly = true;
  return true;
}
function showColdSkeleton({ rail = false, view = false } = {}) {
  if (rail) {
    const list = $('#railList');
    if (list && !list.children.length) {
      list.innerHTML = '<div class="sk-rail" aria-hidden="true"><div class="sk-rail-head"></div><div class="sk-rail-row"></div><div class="sk-rail-row is-short"></div><div class="sk-rail-row"></div><div class="sk-rail-row is-mid"></div></div>';
    }
  }
  if (view && !EMBED) {
    const host = $('#view'), bar = $('#projbar');
    if (bar && !bar.children.length) {
      bar.innerHTML = '<div class="sk-bar" aria-hidden="true"><span class="sk-pill is-title"></span><span class="sk-pill"></span><span class="sk-pill"></span><span class="sk-pill is-sm"></span></div>';
    }
    if (host && !host.children.length) {
      host.innerHTML = '<div class="page sk-page" aria-hidden="true"><div class="sk-sheet"><div class="sk-row"><i></i><b></b><span></span></div><div class="sk-row"><i></i><b class="is-mid"></b><span class="is-sm"></span></div><div class="sk-row"><i></i><b class="is-short"></b><span></span></div><div class="sk-row"><i></i><b></b><span class="is-mid"></span></div></div></div>';
    }
  }
}
