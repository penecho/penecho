// ---------- Study Tasks: the Study panel, Practice, Hints first, the folded tail ----------
// A Task whose page type is Study (l.pageType === 'study', set by its first agent or by you in More) shows a panel beside the
// thread with two tabs: Canvases & pages, every Canvas and page the Task made as a large preview, and Practice, its flashcards
// that are due and the mistakes to fix (GET/POST topicApi(p, l, 'study'), study-practice.js on the server). Clicking a preview
// opens it; Refer puts it in the Task's box; Peek shows the pictures in the lightbox, ← and → going round them. Nothing here
// sends anything: what Practice writes for you waits in the box until you send it. A default Task draws none of this.
//
// line.js and composer.js call four functions, each only after checking it exists:
//   studyDocked(l)                    true only for a study Task: the panel docks beside the thread
//   paintStudyPanel(p, l, host)       draws the panel into host (aside#lpStudy); clears it for any other Task
//   studyLineBoxChipHTML(p, l)        the Hints first chip in the Task's box, aria-pressed = l.hints
//   studyTailSummaryHTML(p, l, m)     one folded row that opens to m.next + m.review (the end of the thread)
const STUDY = { tab:new Map(), data:new Map(), flip:new Map(), busy:new Set(), tail:new Set(), hosts:new Map(), drawn:new WeakMap(), pending:new Map(), timers:new Map() };
const studyOn = l => Boolean(l && l.pageType === 'study');
const studyKey = (p, l) => `${p?.id || ''}:${l?.id || ''}`;
const studyTr = words => (typeof linesT === 'function' ? linesT(words) : words);
const studyReadOnly = (p, l) => Boolean(!p || p.readOnly || (typeof HOSTED !== 'undefined' && HOSTED?.read) || l?.archived || l?.closed);
const studyBase = rel => String(rel || '').split('/').pop();
function studyDocked(l) { return studyOn(l); }

// What the Task made, as large previews: its Canvases (l.pictures and each Work's pictures that are Canvases), and its pages
// (each Work's page outputs, and the page drawn on each Canvas). One card per path, the newest first.
function studyItems(p, l) {
  const canvases = [], pages = [], seen = new Set();
  if (!p || !l) return { canvases, pages };
  let seq = 0;
  const when = rel => Number(fileEntry(p, rel)?.mtime) || 0;
  const pageTitle = (rel, given = '') => (typeof pageTitleFor === 'function' ? pageTitleFor(p, rel, given) : given || studyBase(rel));
  const addPage = (rel, { title = '', image = '' } = {}) => {
    if (!rel || seen.has(rel) || !fileEntry(p, rel)) return;
    seen.add(rel);
    pages.push({ kind:'page', path:rel, title:pageTitle(rel, title), image, when:when(rel), seq:seq++ });
  };
  const addCanvas = pic => {
    const c = pic?.path && typeof canvasByPath === 'function' ? canvasByPath(p, pic.path) : null;
    if (!c || !c.path || seen.has(c.path) || !fileEntry(p, c.path)) return;
    seen.add(c.path);
    canvases.push({ kind:'canvas', path:c.path, source:c.source, title:c.title || pic.title || studyBase(c.path), image:c.path, when:when(c.path), seq:seq++ });
    const page = typeof canvasPage === 'function' ? canvasPage(p, c) : null;
    if (page) addPage(page.path, { title:page.title || '', image:c.path });
  };
  for (const pic of l.pictures || []) addCanvas(pic);
  for (const s of l.stations || []) {
    for (const pic of s.pictures || []) addCanvas(pic);
    for (const o of s.outputs || []) {
      if (o.kind === 'picture') addCanvas(o);
      else if (o.kind === 'page' && !o.code && (typeof isStandalonePagePath !== 'function' || isStandalonePagePath(p, o.path))) addPage(o.path, { title:o.title || '' });
    }
  }
  const newest = (a, b) => (b.when - a.when) || (b.seq - a.seq);
  return { canvases:canvases.sort(newest), pages:pages.sort(newest) };
}
// Peek goes round every picture in the panel, Canvases first, as they show.
function studyPeekList(p, l) {
  const { canvases, pages } = studyItems(p, l);
  return [...new Set([...canvases, ...pages].map(it => it.image).filter(Boolean))];
}

function studyCardHTML(p, l, it, ro) {
  const name = it.title || studyBase(it.path), open = `${studyTr('Open')}: ${name}`;
  const target = it.kind === 'canvas'
    ? `data-act="open-canvas" data-canvas="${esc(it.source)}" data-doc="${esc(l.topicPath || '')}"`
    : `data-act="open-page" data-path="${esc(it.path)}"`;
  const picture = it.image
    ? `<img src="${esc(assetUrl(p, it.image))}" alt="" loading="lazy" draggable="false">`
    : `<span class="fl-mark lp-page-fallback" aria-hidden="true">${ic('doc', 24)}</span><div class="fl-page-preview" data-page-url="${esc(typeof pagePreviewUrl === 'function' ? pagePreviewUrl(p, it.path) : '')}" aria-hidden="true" inert></div>`;
  return `<article class="st-card is-${it.kind}" data-path="${esc(it.path)}">
    <button type="button" class="st-pv" ${target} title="${esc(open)}" aria-label="${esc(open)}">${picture}</button>
    <div class="st-card-m">
      <span class="st-kind" aria-hidden="true">${ic(it.kind === 'canvas' ? 'canvas' : 'doc', 14)}</span>
      <strong class="st-card-t" title="${esc(name)}" data-no-i18n>${esc(name)}</strong>
      <span class="st-acts">
        <button type="button" class="st-act" data-act="study-refer" data-path="${esc(it.path)}"${ro ? ' disabled' : ''}>${ic('at', 14)}<span>Refer</span></button>
        ${it.image ? `<button type="button" class="st-act" data-act="study-peek" data-path="${esc(it.path)}" data-image="${esc(it.image)}">${ic('eye', 14)}<span>Peek</span></button>` : ''}
      </span>
    </div>
  </article>`;
}
function studyMaterialsHTML(p, l, items, ro) {
  if (!items.canvases.length && !items.pages.length) return '<p class="st-empty">Canvases and pages made in this Task show here.</p>';
  const sec = (title, list) => list.length ? `<section class="st-sec"><div class="st-sec-h"><h3>${title}</h3><span class="st-n">${list.length}</span></div><div class="st-cards">${list.map(it => studyCardHTML(p, l, it, ro)).join('')}</div></section>` : '';
  return sec('Canvases', items.canvases) + sec('Pages', items.pages);
}

// ---------- Practice ----------
// The answer of GET study is kept per Task until a Work ends (l.activitySeq changes) or you grade or fix something, which answers
// with the same shape. Cards also fall due with time alone (Again brings a card back minutes later), so while the panel shows the
// Task it reads again when the server's nextDue comes, and at the latest every STUDY_FRESH_MS; entering Practice reads again too,
// unless it read in the last STUDY_TAB_GAP_MS. Only one read runs at a time, and what was shown stays until the answer comes, so
// nothing flickers. A first read that failed waits for Try again; a refresh that failed keeps the last cards and offers Try again.
const STUDY_FRESH_MS = 2 * 60 * 1000, STUDY_TAB_GAP_MS = 15 * 1000, STUDY_MIN_WAIT_MS = 15 * 1000;
const studyText = words => (typeof texInline === 'function' ? texInline(words) : esc(words));
function studyClean(data) {
  const d = data && typeof data === 'object' ? data : {};
  const list = v => (Array.isArray(v) ? v : []);
  return { dueCount:Number(d.dueCount) || 0, cardCount:Number(d.cardCount) || 0, due:list(d.due), decks:list(d.decks), mistakes:list(d.mistakes), resolved:list(d.resolved), nextDue:d.nextDue ?? null };
}
// How long the answer stays good: until the next card the server knows of falls due, and never longer than STUDY_FRESH_MS.
function studyWait(st) {
  const due = Number(st?.data?.nextDue) || Date.parse(st?.data?.nextDue || '') || 0;
  const left = due ? due - Date.now() + 1000 : STUDY_FRESH_MS;
  return Math.min(STUDY_FRESH_MS, Math.max(STUDY_MIN_WAIT_MS, left));
}
function studyLoad(p, l, { force = false, gap = 0 } = {}) {
  const key = studyKey(p, l), seq = l.activitySeq ?? 0, had = STUDY.data.get(key);
  if (had?.loading) return had.loading;
  const age = had ? Date.now() - (had.at || 0) : Infinity;
  if (had && had.seq === seq && (force ? age < gap : age < studyWait(had))) return Promise.resolve(had.data);
  // A refresh keeps the cards and its Try again notice until the answer comes.
  const next = { seq, data:had?.data || null, error:had?.data ? had.error : '', loading:null, at:Date.now() };
  STUDY.data.set(key, next);
  next.loading = api(topicApi(p, l, 'study'))
    .then(data => { if (STUDY.data.get(key) === next) { next.data = studyClean(data); next.error = ''; } return next.data; },
      error => { if (STUDY.data.get(key) === next) next.error = error?.message || 'Could not load Practice.'; return null; })
    .finally(() => { next.loading = null; studyRepaint(key); studyArm(key); });
  return next.loading;
}
// One timer per Task, only while its panel is on screen: it reads again when the answer goes stale.
function studyShown(key) {
  const at = STUDY.hosts.get(key);
  return Boolean(at?.host?.isConnected && at.host.firstElementChild?.dataset?.study === key);
}
function studyArm(key) {
  clearTimeout(STUDY.timers.get(key));
  STUDY.timers.delete(key);
  const st = STUDY.data.get(key);
  if (!st || st.loading || !studyShown(key)) return;
  STUDY.timers.set(key, setTimeout(() => {
    STUDY.timers.delete(key);
    if (!studyShown(key)) return;
    const at = STUDY.hosts.get(key), p = project(at.project), l = p && lineById(p, at.line);
    if (!l || !studyOn(l)) return;
    // Not while you grade, or while the window is hidden: look again later.
    if (STUDY.busy.has(key) || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) { studyArm(key); return; }
    studyLoad(p, l);
  }, studyWait(st)));
}
function studyPracticeHTML(p, l, ro) {
  const key = studyKey(p, l), st = STUDY.data.get(key), d = st?.data, busy = STUDY.busy.has(key);
  if (!d && st?.error) return `<div class="st-box st-err-box"><p class="st-err" role="alert"><span>Could not load Practice.</span> <span data-no-i18n>${esc(st.error)}</span></p><button type="button" class="btn sm" data-act="study-retry">${ic('retry', 14)}<span>Try again</span></button></div>`;
  if (!d) return `<p class="st-loading" role="status" aria-label="Loading"><i class="spin"></i></p>`;
  const stale = st?.error ? `<div class="st-stale" role="status"><span>Could not refresh Practice.</span><button type="button" class="btn sm" data-act="study-retry"${st.loading ? ' disabled' : ''}>${ic('retry', 14)}<span>Try again</span></button></div>` : '';
  const off = ro || busy ? ' disabled' : '';
  const card = d.due[0], flipped = card && STUDY.flip.get(key) === card.id;
  const cards = card
    ? `<div class="st-fc${flipped ? ' is-flipped' : ''}" data-card="${esc(card.id)}">
        <div class="st-fc-front" data-no-i18n>${studyText(card.front)}</div>
        ${flipped
    ? `<div class="st-fc-back" data-no-i18n>${studyText(card.back)}</div><div class="st-grades" role="group">${[['again', 'Again'], ['good', 'Good'], ['easy', 'Easy']].map(([g, label]) => `<button type="button" class="btn sm st-grade is-${g}" data-act="study-grade" data-grade="${g}" data-card="${esc(card.id)}"${off}>${label}</button>`).join('')}</div>`
    : `<button type="button" class="btn sm st-flip" data-act="study-flip" data-card="${esc(card.id)}">Show answer</button>`}
      </div>`
    : d.cardCount
      ? '<p class="st-quiet">Nothing due now</p>'
      : `<p class="st-quiet">No flashcards yet.</p><button type="button" class="btn sm" data-act="study-make-cards"${ro ? ' disabled' : ''}>${ic('spark', 14)}<span>Make flashcards</span></button>`;
  const mistake = (m, fixed) => `<li class="st-mis${fixed ? ' is-fixed' : ''}" data-id="${esc(m.id)}"><div class="st-mis-t"><span data-no-i18n>${studyText(m.text)}</span>${m.fix ? `<small data-no-i18n>${studyText(m.fix)}</small>` : ''}</div>${fixed ? '' : `<button type="button" class="btn sm" data-act="study-practise" data-id="${esc(m.id)}"${ro ? ' disabled' : ''}>Practise</button><button type="button" class="icon-btn st-fix" data-act="study-fix" data-id="${esc(m.id)}" aria-label="Mark fixed" title="Mark fixed"${off}>${ic('check', 15)}</button>`}</li>`;
  return `${stale}<section class="st-box"><div class="st-sec-h"><h3>Due today</h3><span class="st-due-n">${d.dueCount}</span></div>${cards}</section>
    <section class="st-box"><div class="st-sec-h"><h3>Mistakes to fix</h3><span class="st-n">${d.mistakes.length}</span></div>
      ${d.mistakes.length ? `<ul class="st-mis-list">${d.mistakes.map(m => mistake(m, false)).join('')}</ul>` : '<p class="st-quiet">No mistakes to fix.</p>'}
      ${d.resolved.length ? `<details class="st-fixed"><summary>Fixed mistakes <span class="st-n">${d.resolved.length}</span></summary><ul class="st-mis-list">${d.resolved.map(m => mistake(m, true)).join('')}</ul></details>` : ''}
    </section>
    <div class="st-row"><button type="button" class="btn sm" data-act="study-check"${ro ? ' disabled' : ''}>${ic('pen', 14)}<span>Check my solution</span></button></div>`;
}

function studyPanelHTML(p, l) {
  const key = studyKey(p, l), tab = STUDY.tab.get(key) || 'materials', ro = studyReadOnly(p, l), items = studyItems(p, l);
  const due = STUDY.data.get(key)?.data?.dueCount;
  const tabBtn = (id, label, n) => `<button type="button" class="st-tab" data-act="study-tab" data-tab="${id}" aria-pressed="${tab === id}">${label}${n == null ? '' : `<span class="st-n">${n}</span>`}</button>`;
  return `<div class="st-panel" data-study="${esc(key)}" data-line="${esc(l.id)}">
    <div class="st-hd"><div class="st-tabs" role="group">${tabBtn('materials', 'Canvases &amp; pages', items.canvases.length + items.pages.length)}${tabBtn('practice', 'Practice', due)}</div>
      <button type="button" class="icon-btn st-close" data-act="study-close" aria-label="${studyTr('Close')}" title="${studyTr('Close')}">${ic('x', 16)}</button></div>
    <div class="st-body">${tab === 'practice' ? studyPracticeHTML(p, l, ro) : studyMaterialsHTML(p, l, items, ro)}</div>
  </div>`;
}
// Drawn again on every refresh of the Line page, so an unchanged panel is left as it is, and a changed one keeps its scroll and focus.
function studyDraw(p, l, host) {
  const html = studyPanelHTML(p, l);
  if (STUDY.drawn.get(host) === html && host.firstElementChild) return;
  const body = host.querySelector('.st-body'), top = body?.scrollTop || 0, had = host.contains(document.activeElement) ? document.activeElement : null;
  const again = had?.dataset?.act ? `[data-act="${had.dataset.act}"]${['grade', 'id', 'path', 'tab'].map(k => had.dataset[k] ? `[data-${k}="${CSS.escape(had.dataset[k])}"]` : '').join('')}` : '';
  host.innerHTML = html;
  STUDY.drawn.set(host, html);
  const nextBody = host.querySelector('.st-body');
  if (nextBody && top) nextBody.scrollTop = top;
  if (again) host.querySelector(again)?.focus?.({ preventScroll:true });
  if (host.querySelector('.fl-page-preview') && typeof flPreviewMount === 'function') flPreviewMount([...host.querySelectorAll('.fl-page-preview')]);
}
function paintStudyPanel(p, l, host) {
  if (!host) return;
  if (!p || !studyOn(l)) { if (host.innerHTML) host.innerHTML = ''; STUDY.drawn.delete(host); return; }
  const key = studyKey(p, l);
  // The panel now shows this Task: the timer of the Task it showed before stops.
  for (const [k, at] of STUDY.hosts) if (k !== key && at.host === host) { clearTimeout(STUDY.timers.get(k)); STUDY.timers.delete(k); STUDY.hosts.delete(k); }
  STUDY.hosts.set(key, { host, project:p.id, line:l.id });
  const loading = studyLoad(p, l);
  studyDraw(p, l, host);
  if (!STUDY.timers.has(key)) studyArm(key);
  return loading;
}
function studyRepaint(key) {
  const at = STUDY.hosts.get(key);
  if (!studyShown(key)) return;
  const p = project(at.project), l = p && lineById(p, at.line);
  if (p && l) studyDraw(p, l, at.host);
}
function studyCtx(el) {
  const root = el?.closest?.('[data-study]'), p = project(), id = root?.dataset.line || el?.dataset?.line, l = p && id ? lineById(p, id) : null;
  return l ? { p, l, key:studyKey(p, l) } : null;
}
function studySet(key, l, data) {
  STUDY.data.set(key, { seq:l.activitySeq ?? 0, data:studyClean(data), error:'', loading:null, at:Date.now() });
  studyArm(key);
}
// What Practice writes goes into the Task's own box, after anything already typed there. Nothing is sent.
function studyIntoBox(p, { text = '', files = [] } = {}) {
  const form = $('.lp-dock .composer'), key = form?.dataset?.comp;
  if (!key || typeof askIntoBox !== 'function') { toast(studyTr('Open this Task to use its box.')); return null; }
  // In a small window the panel covers the box it just wrote in.
  if (typeof closeStudyDrawer === 'function') closeStudyDrawer();
  askIntoBox(p, key, null, {}, { text, files });
  if (typeof rememberBoxes === 'function') rememberBoxes();
  if (typeof focusBox === 'function') focusBox(form);
  return form;
}
async function studyPost(ctx, body) {
  const { p, l, key } = ctx;
  STUDY.busy.add(key);
  studyRepaint(key);
  try {
    studySet(key, l, await api(topicApi(p, l, 'study'), { method:'POST', body }));
    return true;
  } catch (error) { toast(error.message); return false; }
  finally { STUDY.busy.delete(key); studyRepaint(key); }
}

ACT['study-tab'] = el => {
  const ctx = studyCtx(el); if (!ctx) return;
  STUDY.tab.set(ctx.key, el.dataset.tab === 'practice' ? 'practice' : 'materials');
  studyRepaint(ctx.key);
  // Entering Practice reads again (cards fall due with time), but not for every click back and forth.
  if (el.dataset.tab === 'practice') studyLoad(ctx.p, ctx.l, { force:true, gap:STUDY_TAB_GAP_MS });
};
ACT['study-close'] = () => showStudyPanel(false);
ACT['study-refer'] = el => {
  const ctx = studyCtx(el); if (!ctx || studyReadOnly(ctx.p, ctx.l)) return;
  const { canvases, pages } = studyItems(ctx.p, ctx.l), it = [...canvases, ...pages].find(x => x.path === el.dataset.path);
  if (it) studyIntoBox(ctx.p, { files:[{ path:it.path, name:studyBase(it.path), image:it.kind === 'canvas' }] });
};
ACT['study-peek'] = el => {
  const ctx = studyCtx(el); if (!ctx) return;
  openLightbox(ctx.p, el.dataset.image, { list:studyPeekList(ctx.p, ctx.l), from:el });
};
ACT['study-retry'] = el => {
  const ctx = studyCtx(el); if (!ctx) return null;
  const loading = studyLoad(ctx.p, ctx.l, { force:true });
  studyRepaint(ctx.key);
  return loading;
};
ACT['study-flip'] = el => {
  const ctx = studyCtx(el); if (!ctx) return;
  STUDY.flip.set(ctx.key, el.dataset.card);
  studyRepaint(ctx.key);
  STUDY.hosts.get(ctx.key)?.host?.querySelector('[data-act="study-grade"][data-grade="good"]')?.focus?.();
};
// A grade tried again after a failure keeps its request id, so the server counts it once.
ACT['study-grade'] = el => {
  const ctx = studyCtx(el); if (!ctx || studyReadOnly(ctx.p, ctx.l) || STUDY.busy.has(ctx.key)) return;
  const card = el.dataset.card, grade = el.dataset.grade, was = STUDY.pending.get(ctx.key);
  const requestId = was && was.card === card && was.grade === grade ? was.requestId : (typeof uid === 'function' ? uid('grade-') : `grade-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);
  STUDY.pending.set(ctx.key, { card, grade, requestId });
  return studyPost(ctx, { grade:{ card, grade, requestId } }).then(ok => {
    if (!ok) return;
    STUDY.pending.delete(ctx.key);
    STUDY.flip.delete(ctx.key);
    studyRepaint(ctx.key);
    STUDY.hosts.get(ctx.key)?.host?.querySelector('[data-act="study-flip"]')?.focus?.({ preventScroll:true });
  });
};
ACT['study-fix'] = el => {
  const ctx = studyCtx(el); if (!ctx || studyReadOnly(ctx.p, ctx.l) || STUDY.busy.has(ctx.key)) return;
  return studyPost(ctx, { mistake:{ id:el.dataset.id, fixed:true } });
};
ACT['study-practise'] = el => {
  const ctx = studyCtx(el); if (!ctx || studyReadOnly(ctx.p, ctx.l)) return;
  const m = STUDY.data.get(ctx.key)?.data?.mistakes.find(x => x.id === el.dataset.id);
  if (m) studyIntoBox(ctx.p, { text:studyTr(`Give me three problems that test this mistake: ${m.text}`) });
};
ACT['study-make-cards'] = el => {
  const ctx = studyCtx(el); if (!ctx || studyReadOnly(ctx.p, ctx.l)) return;
  const title = String(ctx.l.title || ctx.l.slug || '').replace(/\s+/g, ' ').trim();
  studyIntoBox(ctx.p, { text:studyTr(`Make flashcards for “${title}”: about 10 cards on what this Task covers. Save them as a CSV with the header front,back in files/${ctx.l.slug}/.`) });
};
// Your working goes on a new Canvas attached to this Task's box (the box's own Canvas button), with the request already written.
ACT['study-check'] = el => {
  const ctx = studyCtx(el); if (!ctx || studyReadOnly(ctx.p, ctx.l)) return;
  const form = studyIntoBox(ctx.p, { text:studyTr('Check my solution on the attached Canvas: mark the first step that goes wrong and say how to fix it.') });
  if (form && typeof openDrawing === 'function') Promise.resolve(openDrawing(ctx.p, form)).catch(error => toast(error.message));
};

// ---------- Hints first ----------
function studyLineBoxChipHTML(p, l) {
  if (!studyOn(l)) return '';
  const on = Boolean(l.hints);
  return `<button type="button" class="pa-chip is-toggle st-hints-chip${on ? ' is-on' : ''}" data-act="study-hints" data-line="${esc(l.id)}" aria-pressed="${on}"${studyReadOnly(p, l) ? ' disabled' : ''}>${ic('hint', 13)}<span>Hints first</span></button>`;
}
ACT['study-hints'] = async el => {
  const p = project(), l = p && lineById(p, el.dataset.line);
  if (!l || studyReadOnly(p, l) || el.getAttribute('aria-busy') === 'true') return;
  const next = !l.hints;
  const show = on => { l.hints = on; el.setAttribute('aria-pressed', String(on)); el.classList.toggle('is-on', on); };
  show(next);
  el.setAttribute('aria-busy', 'true');
  try { await act(l, 'study', { hints:next }, p); }
  catch (error) { show(!next); toast(error.message); }
  finally { el.removeAttribute('aria-busy'); }
};

// ---------- The folded tail ----------
// The end of a study Task's thread (what to do next, review all) folds into one row; opened, it shows them as they were.
function studyTailSummaryHTML(p, l, m = {}) {
  if (!studyOn(l)) return '';
  const inner = `${m?.next || ''}${m?.review || ''}`;
  if (!inner.trim()) return '';
  const key = studyKey(p, l), open = STUDY.tail.has(key) || m.open === true;
  return `<div class="st-tail${open ? ' is-open' : ''}" data-study="${esc(key)}" data-line="${esc(l.id)}"><button type="button" class="st-tail-row" data-act="study-tail" aria-expanded="${open}">${ic('right', 14)}<span>Show details</span></button><div class="st-tail-body"${open ? '' : ' hidden'}>${inner}</div></div>`;
}
ACT['study-tail'] = el => {
  const wrap = el.closest('.st-tail'), key = wrap?.dataset.study; if (!wrap) return;
  const open = el.getAttribute('aria-expanded') !== 'true', body = wrap.querySelector('.st-tail-body');
  if (open) STUDY.tail.add(key); else STUDY.tail.delete(key);
  el.setAttribute('aria-expanded', String(open));
  wrap.classList.toggle('is-open', open);
  if (body) { if (open) body.removeAttribute('hidden'); else body.setAttribute('hidden', ''); }
};
