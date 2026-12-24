// A deck slide by slide: every slide in the Result column (line/result-pane.js), and one of them large over the page with the others
// beside it. Slides are drawn live by the Widget host (slideFrame, ppt.js), a few at a time and only where they are looked at.
globalThis.linesAddPhrases?.({ 'Present':'放映', 'Previous slide':'上一页', 'Next slide':'下一页', 'Slides of this deck':'这份演示文稿的页面' }, [
  [/^Slide (\d+) of (\d+)$/, '第 $1 页,共 $2 页'],
]);
const DECKS = new Map(), DECKS_KEPT = 3, DECK_AT_ONCE = 2, DECK_FRAMES = 14, DECK_WAIT_MS = 9000;

// The slides of a Canvas, kept while its file is the same.
function deckOf(p, source) {
  const c = canvasByPath(p, source), key = `${p.id}:${source}:${Math.round(c?.mtime || 0)}`;
  if (!DECKS.has(key)) {
    const read = api(`${pathFor(p.id)}/canvas-slides?path=${encodeURIComponent(source)}`);
    read.catch(() => DECKS.delete(key));
    DECKS.set(key, read);
    while (DECKS.size > DECKS_KEPT) DECKS.delete(DECKS.keys().next().value);
  }
  return DECKS.get(key);
}
// A slide's place. Its title stands there until it is drawn.
const deckSlideHTML = (i, n, title, act = '') => `<button type="button" class="dk-s" data-i="${i}"${act} aria-label="Slide ${i + 1} of ${n}"><span class="dk-glass"><span class="dk-t" data-no-i18n>${esc(title || '')}</span></span></button>`;

// The slides under root, drawn as they come into view. stop() gives every frame back.
function deckWall(root, slides) {
  const hostUrl = pptHostUrl(), near = new Set(), drawn = new Map();
  let loading = 0, over = false;
  const next = () => {
    if (over) return;
    for (const el of near) {
      if (loading >= DECK_AT_ONCE) return;
      if (!drawn.has(el)) draw(el);
    }
  };
  const draw = el => {
    loading++;
    let timer = setTimeout(() => settle(false), DECK_WAIT_MS);
    const settle = ok => {
      if (!timer) return;
      clearTimeout(timer); timer = 0; loading--;
      if (ok) el.classList.add('is-drawn');
      next();
    };
    const one = slideFrame(slides[+el.dataset.i], hostUrl, m => { if (m.type === 'penecho-widget-capture-ready') settle(true); });
    drawn.set(el, { ...one, settle });
    $('.dk-glass', el).append(one.frame);
    // A long deck gives back the frames that are out of sight, the oldest first.
    for (const [old, was] of drawn) {
      if (drawn.size <= DECK_FRAMES) break;
      if (!near.has(old)) { was.settle(false); was.remove(); old.classList.remove('is-drawn'); drawn.delete(old); }
    }
  };
  const seen = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) if (isIntersecting) near.add(target); else near.delete(target);
    next();
  }, { root, rootMargin:'50% 0px' });
  const fit = new ResizeObserver(() => {
    const glass = $('.dk-glass', root);
    if (glass?.clientWidth) root.style.setProperty('--dk', String(glass.clientWidth / 1280));
  });
  for (const el of $$('.dk-s', root)) seen.observe(el);
  fit.observe(root);
  return { stop() {
    if (over) return;
    over = true; seen.disconnect(); fit.disconnect();
    for (const one of drawn.values()) { one.settle(false); one.remove(); }
    drawn.clear();
  } };
}

// ---------- One slide, large ----------
// ← and → turn the page, Present fills the screen. The slides before and after are drawn ahead, so a page turns at once.
const DV = { slides:[], i:0, big:new Map(), wall:null };
const deckShown = () => { const box = $('#lightbox'); return box && !box.hidden ? $('.dv', box) : null; };
async function openDeck(p, source, i = 0, from = null) {
  const c = canvasByPath(p, source);
  if (!c?.slides) return;
  const opening = ++FV.opening, box = $('#lightbox');
  let deck;
  try { deck = await deckOf(p, source); } catch { /* Its picture is shown instead. */ }
  if (opening !== FV.opening || project()?.id !== p.id) return;
  if (!deck?.slides?.length) { openLightbox(p, c.path, { from }); return; }
  const n = deck.slides.length;
  box.innerHTML = `<div class="dv" role="dialog" aria-modal="true" aria-label="${esc(deck.title || c.title || '')}">
    <header class="dv-bar"><strong data-no-i18n>${esc(deck.title || c.title || '')}</strong><span class="dv-count"></span><span class="dv-gap"></span>
      <button type="button" class="btn sm" data-act="deck-edit" data-canvas="${esc(source)}">${ic('pen', 14)}<span>Edit on canvas</span></button>${pptDownloadButton(c)}
      <button type="button" class="btn sm" data-act="deck-present">${ic('expand', 14)}<span>Present</span></button>
      <button type="button" class="icon-btn" data-act="lb-close" aria-label="Close" title="Close">${ic('x', 18)}</button></header>
    <div class="dv-list" role="group" aria-label="Slides of this deck">${deck.slides.map((s, at) => deckSlideHTML(at, n, s.title, ' data-act="deck-go"')).join('')}</div>
    <div class="dv-stage" tabindex="-1"><div class="dv-page"></div>
      <button type="button" class="dv-turn is-back" data-act="deck-turn" data-d="-1" aria-label="Previous slide">${ic('left', 20)}</button>
      <button type="button" class="dv-turn is-next" data-act="deck-turn" data-d="1" aria-label="Next slide">${ic('right', 20)}</button></div>
  </div>`;
  box.hidden = false;
  if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(box);
  Object.assign(DV, { slides:deck.slides, i:-1, big:new Map() });
  const stage = $('.dv-stage', box);
  const fit = new ResizeObserver(() => {
    const k = Math.min(stage.clientWidth / 1280, stage.clientHeight / 720);
    if (k > 0) stage.style.setProperty('--dk', String(k));
  });
  fit.observe(stage);
  box.addEventListener('penecho-lightbox-closed', () => {
    fit.disconnect(); DV.wall?.stop();
    for (const one of DV.big.values()) one.remove();
    Object.assign(DV, { slides:[], big:new Map(), wall:null });
    if (from?.isConnected) from.focus({ preventScroll:true });
  }, { once:true });
  deckGo(Math.min(n - 1, Math.max(0, i)));
  stage.focus({ preventScroll:true });
  // The small ones come after the large one has had the first turn.
  setTimeout(() => { if (deckShown() && DV.slides === deck.slides) DV.wall = deckWall($('.dv-list', box), deck.slides); }, 60);
}
function deckGo(i) {
  const dv = deckShown(), n = DV.slides.length;
  if (!dv || i < 0 || i >= n || i === DV.i) return;
  DV.i = i;
  const page = $('.dv-page', dv), hostUrl = pptHostUrl();
  for (const [at, one] of DV.big) if (Math.abs(at - i) > 1) { one.remove(); DV.big.delete(at); }
  const make = at => {
    if (at < 0 || at >= n || DV.big.has(at)) return;
    const one = slideFrame(DV.slides[at], hostUrl, m => {
      if (m.type !== 'penecho-widget-capture-ready') return;
      one.frame.classList.add('is-drawn');
      if (at === DV.i) { make(at + 1); make(at - 1); }
    });
    DV.big.set(at, one);
    page.append(one.frame);
  };
  make(i);
  if (DV.big.get(i).frame.classList.contains('is-drawn')) { make(i + 1); make(i - 1); }
  for (const [at, one] of DV.big) one.frame.classList.toggle('is-on', at === i);
  $('.dv-count', dv).textContent = `${i + 1} / ${n}`;
  $('[data-d="-1"]', dv).disabled = i === 0;
  $('[data-d="1"]', dv).disabled = i === n - 1;
  for (const el of $$('.dv-list .dk-s', dv)) el.setAttribute('aria-current', String(+el.dataset.i === i));
  $(`.dv-list .dk-s[data-i="${i}"]`, dv)?.scrollIntoView?.({ block:'nearest' });
}
ACT['open-deck'] = el => { const p = project(); if (p) return openDeck(p, el.dataset.canvas, +el.dataset.i || 0, el); };
ACT['deck-edit'] = el => {
  const p = project(), c = canvasByPath(p, el.dataset.canvas);
  closeLightbox();
  if (c) void openCanvasPage(canvasUrl(p, { source:c.source, doc:c.topic ? `lines/${c.topic}.md` : '', title:c.title }), null);
};
ACT['deck-go'] = el => deckGo(+el.dataset.i);
ACT['deck-turn'] = el => deckGo(DV.i + +el.dataset.d);
ACT['deck-present'] = () => { const stage = $('.dv-stage', deckShown()); stage?.requestFullscreen?.().then(() => stage.focus({ preventScroll:true })).catch(() => {}); };
const DECK_KEYS = { ArrowLeft:-1, ArrowUp:-1, PageUp:-1, ArrowRight:1, ArrowDown:1, PageDown:1, ' ':1 };
document.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !(e.key in DECK_KEYS || e.key === 'Home' || e.key === 'End') || !deckShown() || $('#menu')) return;
  if (e.key === ' ' && e.target.closest?.('button')) return;
  e.preventDefault(); e.stopPropagation();
  deckGo(e.key === 'Home' ? 0 : e.key === 'End' ? DV.slides.length - 1 : Math.min(DV.slides.length - 1, Math.max(0, DV.i + DECK_KEYS[e.key])));
}, true);
