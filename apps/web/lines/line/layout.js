// The columns of a Line page and their widths.
function dismissNext(lineId, key) {
  if (!lineId || !key) return;
  LINE_LIFE.nextDismissed.set(lineId, key);
  try {
    if (typeof localStorage === 'undefined') return;
    const store = loadNextDismissedStore();
    store[lineId] = key;
    const keys = Object.keys(store);
    if (keys.length > 60) for (const k of keys.slice(0, keys.length - 60)) delete store[k];
    localStorage.setItem(NEXT_DISMISSED_KEY, JSON.stringify(store));
  } catch { /* Keep in-memory dismissal. */ }
}
function clearNextDismissed(lineId) {
  if (!lineId) return;
  LINE_LIFE.nextDismissed.delete(lineId);
  try {
    if (typeof localStorage === 'undefined') return;
    const store = loadNextDismissedStore();
    if (Object.prototype.hasOwnProperty.call(store, lineId)) {
      delete store[lineId];
      localStorage.setItem(NEXT_DISMISSED_KEY, JSON.stringify(store));
    }
  } catch { /* Ignore storage failures. */ }
}
const STEP_DEFS = [
  { id:'idea', name:'Idea' },
  { id:'plan', name:'Plan' },
  { id:'design', name:'Design' },
  { id:'build', name:'Build' },
  { id:'check', name:'Check' },
];
const DEFAULT_STAGE_HELPERS = {
  idea:{ line:'Pick a direction before anything is made.', skills:['Ask only what only you know', 'Follow what is there', 'Pick a direction'], opinions:["Devil's advocate"] },
  plan:{ line:'Agree what "done" means, then the steps.', skills:['Done-when list', 'Plan an implementation', 'Outline first'], opinions:['Plan review', 'Simpler way'] },
  design:{ line:'Design screens and every state before building.', skills:['Design a web page', 'Design every state'], opinions:['Screen walkthrough', 'UI design', 'Accessibility check'] },
  build:{ line:'Build with tests and clear verification.', skills:['Tests with every change', 'Follow what is there', 'Prove it before done'], opinions:['Code correctness', 'Security check', 'Acceptance review'] },
  changes:{ line:'Small, safe changes later, without breaking what works.', skills:['Debug a problem', 'Small safe change'], opinions:['Upgrade compatibility', 'Regression review'] },
  check:{ line:'Try the real thing before you are asked to look.', skills:['Test a web app', 'Prove it before done'], opinions:['Acceptance review', 'Screen walkthrough'] },
};
const STEP_PLAN_RE = /\b(?:plan|plans|planning|spec|specs|roadmap|architecture|proposal|strategy)\b|方案|计划|规划/i;
const STEP_BUILD_RE = /\b(?:implement|implementation|build|code|coding|fix|fixes|bug|bugs|refactor|commit|branch|deploy)\b|实现|修复|代码/i;
const STEP_FIX_RE = /\b(?:fix|bug|wrong|broken|error|crash|glitch|clip|overflow|regression|typo|cannot|can't|doesn't|failed|failing)\b|修复|修一下|报错|崩溃|错了|问题|bug/i;
const STEP_DESIGN_RE = /\b(?:design|designs|prototype|prototypes|mock-?ups?|pages?|ui|ux|layout|wireframes?|slides?|deck|ppt)\b|设计|原型|页面|幻灯片/i;
const STEP_ROUNDTABLE_RE = /\b(?:roundtable|views? of \d|think together|compare|opinions?)\b|圆桌|一起讨论/i;
const STEP_PAGE_RE = /\.(?:html?|pptx?|key|pdf|png|jpe?g|gif|webp|svg)$/i;
const stepCount = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const lineTasksMode = () => Boolean(!S.lineRawThread);
function lineBriefDocked(l) {
  const mapped = window.CodeMapImpact?.enabled(l);
  if (l?.pageType === 'study' || (lineTasksMode() && !mapped)) return false;
  if (!l || S.lineSel || (typeof lifePanelOpen === 'function' && lifePanelOpen(l))) return false;
  if ((mapped ? LINE_LIFE.shownMapBrief !== l.id : LINE_LIFE.briefHidden) || (typeof EMBED !== 'undefined' && EMBED)) return false;
  const page = $('#linePage');
  if (page?.classList?.contains('has-browser')) return false;
  return typeof innerWidth === 'undefined' ? true : innerWidth > 1100;
}
const BRIEF_WIDTH_KEY = 'penecho.briefWidth';
function savedBriefWidth() {
  try {
    const raw = Number(typeof localStorage !== 'undefined' ? localStorage.getItem(BRIEF_WIDTH_KEY) : 0);
    return Number.isFinite(raw) && raw >= 340 && raw <= 640 ? Math.round(raw) : 0;
  } catch { return 0; }
}
// Brief can be docked beside the Work or open in the panel.
function lineBriefShown(l) {
  if (!l || typeof LINE_LIFE === 'undefined') return false;
  if (lifePanelOpen(l) && LINE_LIFE.mode === 'brief') return true;
  return Boolean(!S.lineSel && $('#linePage')?.classList?.contains('has-brief'));
}
function syncBriefColumn(l) {
  const page = $('#linePage'), brief = $('#lpBrief');
  if (!page) return;
  if (window.CodeMapImpact?.enabled(l)) watchStudyPage(page);
  const docked = Boolean(l && brief && !page.classList.contains('has-panel') && lineBriefDocked(l));
  page.classList.toggle('has-brief', docked);
  if (brief) brief.hidden = !docked;
  if (docked) {
    window.CodeMapImpact?.mountImpact(brief.querySelector('.cmi-impact'), { projectId:S.cur, view:'brief', line:l });
    const w = savedBriefWidth();
    if (w) page.style.setProperty('--lp-brief-width', `${w}px`);
    else page.style.removeProperty('--lp-brief-width');
  }
}
function mountBriefResize() {
  const brief = $('#lpBrief'), page = $('#linePage');
  if (!brief || !page || brief._resizeWired) return;
  brief._resizeWired = true;
  brief.addEventListener('pointerdown', e => {
    const handle = e.target?.closest?.('.lb-resize');
    if (!handle || e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startW = brief.getBoundingClientRect().width || 430;
    const maxW = Math.min(640, Math.max(420, Math.floor((page.getBoundingClientRect().width || 1200) * 0.52)));
    page.classList.add('is-resizing-brief');
    handle.classList.add('is-dragging');
    const onMove = ev => {
      const next = Math.round(clamp(startW + (startX - ev.clientX), 340, maxW));
      page.style.setProperty('--lp-brief-width', `${next}px`);
      try { localStorage.setItem(BRIEF_WIDTH_KEY, String(next)); } catch {}
    };
    const onUp = () => {
      page.classList.remove('is-resizing-brief');
      handle.classList.remove('is-dragging');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
  brief.addEventListener('dblclick', e => {
    if (!e.target?.closest?.('.lb-resize')) return;
    page.style.removeProperty('--lp-brief-width');
    try { localStorage.removeItem(BRIEF_WIDTH_KEY); } catch {}
  });
}
// ---------- The Study column (a study Task only; study.js paints inside it) ----------
// It has its own dock rule: never beside This Run (or the Topic panel), a Canvas (EMBED) or the browser pane;
// you can close it, which is remembered, and More opens it again. At 1100px or less, or when study.js says so,
// the Task keeps the whole page and the panel shows only when opened from More, over it.
const STUDY_WIDTH_KEY = 'penecho.studyWidth';
const STUDY_CLOSED_KEY = 'penecho.studyClosed';
const STUDY_PANEL = { closed:null, drawer:'' };
function studyPanelClosed() {
  if (STUDY_PANEL.closed === null) { try { STUDY_PANEL.closed = localStorage.getItem(STUDY_CLOSED_KEY) === '1'; } catch { STUDY_PANEL.closed = false; } }
  return STUDY_PANEL.closed;
}
const clampStudyWidth = w => Math.round(Math.min(640, Math.max(340, Number(w) || 0)));
function savedStudyWidth() {
  try {
    const raw = Number(typeof localStorage !== 'undefined' ? localStorage.getItem(STUDY_WIDTH_KEY) : 0);
    return Number.isFinite(raw) && raw >= 340 && raw <= 640 ? Math.round(raw) : 0;
  } catch { return 0; }
}
function lineStudyMode(l, page = $('#linePage')) {
  if (!l || l.pageType !== 'study' || typeof paintStudyPanel !== 'function') return '';
  if (typeof EMBED !== 'undefined' && EMBED) return '';
  if (S.lineSel || (typeof lifePanelOpen === 'function' && lifePanelOpen(l))) return '';
  if (page?.classList?.contains('has-panel') || page?.classList?.contains('has-browser')) return '';
  if (lineStudySmall(l, page)) return STUDY_PANEL.drawer === l.id ? 'drawer' : '';
  return studyPanelClosed() ? '' : 'dock';
}
function lineStudySmall(l, page = $('#linePage')) {
  if (typeof innerWidth !== 'undefined' && innerWidth <= 1100) return true;
  const w = page?.getBoundingClientRect?.().width || 0;
  return (w > 0 && w <= 860) || Boolean(page?.classList?.contains('has-brief')) || (typeof studyDocked === 'function' && !studyDocked(l));
}
function showStudyPanel(open) {
  const p = project(), l = p && S.route?.view === 'line' ? lineById(p, S.route.line) : null;
  if (l?.pageType !== 'study') return;
  if (lineStudySmall(l)) STUDY_PANEL.drawer = open ? l.id : '';
  else {
    STUDY_PANEL.closed = !open;
    try { if (open) localStorage.removeItem(STUDY_CLOSED_KEY); else localStorage.setItem(STUDY_CLOSED_KEY, '1'); } catch {}
  }
  syncStudyColumn(p, l);
  (open ? $('#lpStudyBody [data-act="study-close"]') : $('#lpHead [data-act="line-menu"]'))?.focus?.({ preventScroll:true });
}
function closeStudyDrawer() { if (STUDY_PANEL.drawer) showStudyPanel(false); }
// More's way to the panel: the only one in a small window, and the way back once it is closed.
function studyPanelMenuItems(l) {
  if (l?.pageType !== 'study' || (typeof EMBED !== 'undefined' && EMBED)) return [];
  const shown = Boolean(lineStudyMode(l));
  return [{ label:typeof studyPractices === 'function' && !studyPractices() ? 'Canvases & pages' : 'Canvases & practice', icon:'panel', on:shown, checked:shown, fn:() => showStudyPanel(!shown) }];
}
const lineStudyAsideHTML = (mode = '') => `<aside class="lp-study${mode === 'drawer' ? ' is-drawer' : ''}" id="lpStudy" aria-label="Study" data-mode="${mode}"${mode ? '' : ' hidden'}><div class="lp-study-resize" role="separator" aria-orientation="vertical" aria-label="Resize Study panel" title="Drag to resize · Double-click to reset"></div><div class="lp-study-body" id="lpStudyBody" data-mode="${mode}"></div></aside>`;
function syncStudyColumn(p, l, { ifChanged = false } = {}) {
  const page = $('#linePage');
  if (!page) return;
  let aside = $('#lpStudy', page);
  if (!l || l.pageType !== 'study') {
    aside?.remove();
    page.classList.remove('has-study');
    page.style.removeProperty('--lp-study-width');
    return;
  }
  const mode = lineStudyMode(l, page);
  if (ifChanged && aside && (aside.dataset.mode || '') === mode) return;
  if (!aside) {
    const holder = document.createElement('div');
    holder.innerHTML = lineStudyAsideHTML(mode);
    aside = holder.firstElementChild;
    const after = $('#lpBrief', page);
    if (after) after.after(aside); else page.appendChild(aside);
  }
  const body = $('#lpStudyBody', aside);
  page.classList.toggle('has-study', mode === 'dock');
  aside.hidden = !mode;
  aside.dataset.mode = mode;
  aside.classList.toggle('is-drawer', mode === 'drawer');
  if (body) body.dataset.mode = mode;
  const w = mode === 'dock' ? savedStudyWidth() : 0;
  if (w) page.style.setProperty('--lp-study-width', `${w}px`);
  else page.style.removeProperty('--lp-study-width');
  mountStudyResize(page, aside);
  watchStudyPage(page);
  if (mode && body && typeof paintStudyPanel === 'function') paintStudyPanel(p, l, body);
}
function mountStudyResize(page, aside) {
  if (!aside || aside._resizeWired) return;
  aside._resizeWired = true;
  aside.addEventListener('pointerdown', e => {
    const handle = e.target?.closest?.('.lp-study-resize');
    if (!handle || e.button !== 0 || aside.dataset.mode !== 'dock') return;
    e.preventDefault();
    const startX = e.clientX;
    const startW = aside.getBoundingClientRect().width || 420;
    const maxW = Math.min(640, Math.max(420, Math.floor((page.getBoundingClientRect().width || 1200) * 0.52)));
    page.classList.add('is-resizing-study');
    handle.classList.add('is-dragging');
    const onMove = ev => {
      const next = Math.min(maxW, clampStudyWidth(startW + (startX - ev.clientX)));
      page.style.setProperty('--lp-study-width', `${next}px`);
      try { localStorage.setItem(STUDY_WIDTH_KEY, String(next)); } catch {}
    };
    const onUp = () => {
      page.classList.remove('is-resizing-study');
      handle.classList.remove('is-dragging');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
  aside.addEventListener('dblclick', e => {
    if (!e.target?.closest?.('.lp-study-resize')) return;
    page.style.removeProperty('--lp-study-width');
    try { localStorage.removeItem(STUDY_WIDTH_KEY); } catch {}
  });
}
// The browser pane and the window width change without a repaint of the Task: the column follows them.
function studyColumnFollow() {
  const p = typeof project === 'function' ? project() : null, l = p && S.route?.view === 'line' ? lineById(p, S.route.line) : null;
  if (l?.pageType === 'study' && $('#lpStudy')) syncStudyColumn(p, l, { ifChanged:true });
  else if (window.CodeMapImpact?.enabled(l)) syncBriefColumn(l);
}
function watchStudyPage(page) {
  if (!page || page._studyWatched || typeof MutationObserver === 'undefined') return;
  page._studyWatched = true;
  let had = page.classList.contains('has-browser');
  new MutationObserver(() => {
    const has = page.classList.contains('has-browser');
    if (has !== had) { had = has; studyColumnFollow(); }
  }).observe(page, { attributes:true, attributeFilter:['class'] });
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  let studyResizeTimer = 0;
  window.addEventListener('resize', () => { clearTimeout(studyResizeTimer); studyResizeTimer = setTimeout(studyColumnFollow, 120); });
}
