// The Result column: what a Task has made, beside the steps that made it. A page runs in a phone or in a computer's window, a deck shows
// every slide, a picture is fitted, and the sign-off is at the foot. It is there when there is something to look at and room for it;
// This Run, the browser pane and a task map someone opened stand in its place while they are open.
// It follows paintLineLifecycle and polls nothing. Idle it is one live page, in place of the small ones in the conversation.
globalThis.linesAddPhrases?.({
  'Resize the result':'调整结果栏宽度', 'Show the result':'显示结果', 'Hide the result':'隐藏结果', 'Computer':'电脑', 'Open large':'放大查看', 'Screen':'屏幕',
  'Everything this Task made':'本任务的全部成果', 'Mark unreviewed':'标为未审阅',
});
const RESULT_WIDTH_KEY = 'penecho.resultWidth', RESULT_CLOSED_KEY = 'penecho.resultClosed';
// The Task page needs this much room before the column stands beside it. An older result than the last few requests stays in its own request.
const RESULT_ROOM = 940, RESULT_MIN = 320, RESULT_LOOK_BACK = 4, RESULT_SWAP_MS = 1500;
const RESULT_SCREENS = { phone:{ w:390, h:844, least:.6, edge:9 }, computer:{ w:1280, h:940, least:.25, edge:0 } };
const RESULT_PANE = { closed:null, at:null, picked:new Map(), screens:new Map(), wall:null, deck:'', timer:0, swapped:0 };

function resultPaneClosed() {
  if (RESULT_PANE.closed === null) { try { RESULT_PANE.closed = localStorage.getItem(RESULT_CLOSED_KEY) === '1'; } catch { RESULT_PANE.closed = false; } }
  return RESULT_PANE.closed;
}
function resultPaneRoom(l, page) {
  if (!l || l.pageType === 'study' || !lineTasksMode() || (typeof EMBED !== 'undefined' && EMBED)) return false;
  if (typeof innerWidth !== 'undefined' && innerWidth <= 1100) return false;
  // A page that is not laid out, under an open Canvas for one, has no room; it is asked again when it gets its size.
  return (page?.clientWidth || 0) - ($('#lpSide', page)?.offsetWidth || 0) >= RESULT_ROOM;
}
// The request whose result the column shows has no small previews of its own.
const resultPaneShows = (l, t) => Boolean(RESULT_PANE.at && RESULT_PANE.at.line === l.id && RESULT_PANE.at.task === t.id);

// How one output is looked at. null when it cannot be shown on this computer.
function resultLook(p, l, o) {
  const deck = o.canvasSource ? canvasByPath(p, o.canvasSource) : null;
  if (deck?.slides) return { kind:'deck', o, source:deck.source, slides:deck.slides, rev:Math.round(deck.mtime || 0) };
  if (o.isPage) {
    const url = o.code ? codePagePreviewUrl(p, l, o.stepId, o.path) : pagePreviewUrl(p, o.path);
    return url ? { kind:'page', o, url } : null;
  }
  const url = assetUrl(p, o.path);
  return url ? { kind:'pic', o, url } : null;
}
// The newest request with something to look at. What a workflow's finished steps have made stands here while the next step checks or fixes it;
// a request that has made nothing yet leaves the last result standing.
function resultLooks(p, l, m) {
  const tasks = m?.tasks || [];
  for (let i = tasks.length - 1, left = RESULT_LOOK_BACK; i >= 0 && left; i--) {
    const t = tasks[i], result = taskResultOf(p, l, t), made = result.resultRun ? result.wfResultRuns : workflowMakers(t), resultRun = result.resultRun || made.at(-1)?.run;
    if (!resultRun) continue;
    left--;
    const outs = collectResultOutputs(p, l, made, resultRun);
    const looks = [...outs.pages, ...outs.pics].map(o => resultLook(p, l, o)).filter(Boolean);
    if (looks.length) return { t, looks, step:resultRun.s.id };
  }
  return null;
}
// What it opens with: what you picked, else what was chosen, else what the last Run made, a page or a deck before a picture.
function resultFirst(found) {
  const chosen = found.t.chosen?.paths?.[0] || found.t.chosen?.path, last = found.looks.at(-1).o.stepId, newest = found.looks.filter(x => x.o.stepId === last);
  return found.looks.find(x => x.o.path === chosen) || newest.find(x => x.kind !== 'pic') || newest[0];
}
const resultPicked = (l, found) => found.looks.find(x => x.o.path === RESULT_PANE.picked.get(l.id)) || resultFirst(found);

// Most pages are made for a computer. One written for a phone (work-outputs.js reads its styles), or asked for as a phone screen, opens as a phone.
const RESULT_PHONE_RE = /\b(?:mobile|phone|iphone|android)[\s-]+(?:app|screens?|pages?|views?|ui|first|layout)\b|手机(?:端|版|页|屏|应用|界面|App)|移动端|小程序/i;
const resultScreenFor = (found, look) => RESULT_PANE.screens.get(look.o.path)
  || (look.o.phone || RESULT_PHONE_RE.test(`${look.o.title || ''} ${look.o.path} ${found.t.ask?.text || ''}`) ? 'phone' : 'computer');

// ---------- What stands in it ----------
const resultBtn = (act, icon, label, more = '') => `<button type="button" class="rp-btn" data-act="${act}" title="${label}" aria-label="${label}"${more}>${ic(icon, 17)}</button>`;
function resultBarHTML(p, l, look, screen) {
  const o = look.o, canvas = o.canvasSource ? canvasByPath(p, o.canvasSource) : null;
  const seg = look.kind === 'page'
    ? `<span class="rp-seg" role="group" aria-label="Screen">${[['phone', 'Phone'], ['computer', 'Computer']].map(([id, name]) => `<button type="button" data-act="result-screen" data-screen="${id}" aria-pressed="${screen === id}" title="${name}" aria-label="${name}">${ic(id, 17)}</button>`).join('')}</span>` : '';
  const edit = canvas ? `<button type="button" class="rp-word" data-act="open-canvas" data-canvas="${esc(canvas.source)}" data-doc="${esc(l.topicPath || '')}">${ic('pen', 15)}<span>Edit on canvas</span></button>` : '';
  const large = look.kind === 'deck' ? `<button type="button" class="rp-btn" data-act="open-deck" data-canvas="${esc(look.source)}" title="Open large" aria-label="Open large">${ic('expand', 17)}</button>`
    : `<button type="button" class="rp-btn" ${outOpenAttrs(p, l, o)} title="Open large" aria-label="Open large">${ic('expand', 17)}</button>`;
  return `${seg}${edit}${look.kind === 'deck' ? pptDownloadButton(canvas, 'rp-word') : ''}<span class="rp-gap"></span>${large}${resultBtn('result-close', 'x', 'Hide the result')}`;
}
function resultPicksHTML(p, l, looks, look) {
  if (looks.length < 2) return '';
  return looks.map(({ o, kind }) => `<button type="button" class="rp-pick" data-act="result-pick" data-path="${esc(o.path)}" aria-pressed="${o.path === look.o.path}" title="${esc(o.title)}">${outThumbHTML(p, l, o, kind === 'page' ? 'page' : o.canvasSource ? 'canvas' : 'image')}<span class="rp-pick-t" data-no-i18n>${esc(o.title)}</span></button>`).join('');
}
// The Task's sign-off, where the result is. The same question as the section at the end of the conversation.
function resultPillHTML(p, l) {
  const sign = lineSignoff(l);
  if (!sign || (!sign.show && !sign.reviewed.length)) return '';
  const busy = S.lineMarkSaving?.has(`${p.id}:${l.id}`) ? ' disabled aria-busy="true"' : '', line = esc(l.id);
  // What it is, and under the pointer what a click does. Both keep the same width.
  const two = (icon, is, does, act) => `<span aria-hidden="true">${ic(icon, 18)}<span>${is}</span></span><span aria-hidden="true">${ic(act, 17)}<span>${does}</span></span>`;
  return sign.show
    ? `<button type="button" class="rp-pill" data-act="all-reviewed" data-line="${line}" aria-label="Mark reviewed"${busy}>${two('eye', 'To review', 'Mark reviewed', 'check')}</button>`
    : `<button type="button" class="rp-pill is-done" data-act="lt-unreview-line" data-line="${line}" data-steps="${esc(sign.reviewed.map(s => s.id).join(','))}" aria-label="Mark unreviewed"${busy}>${two('check', 'Reviewed', 'Undo', 'undo')}</button>`;
}
const RESULT_ASIDE = `<div class="rp-resize" role="separator" aria-orientation="vertical" aria-label="Resize the result"></div>
  <div class="rp-bar"></div><div class="rp-stage"></div><div class="rp-picks" role="group" aria-label="Everything this Task made"></div><div class="rp-foot"></div>`;

// Called before the conversation is drawn, which leaves out what stands here.
function syncResultPane(p, l, m) {
  const page = $('#linePage'), found = page && resultPaneRoom(l, page) ? resultLooks(p, l, m) : null;
  const on = Boolean(found) && !resultPaneClosed();
  RESULT_PANE.at = on ? { line:l.id, task:found.t.id } : null;
  if (!page) return;
  page.classList.toggle('has-result', on);
  page.classList.toggle('can-result', Boolean(found) && !on);
  watchResultRoom(page);
  let aside = $('#lpResult', page);
  if (!on) { resultStageStop(); aside?.remove(); return; }
  if (!aside) {
    aside = document.createElement('aside');
    aside.className = 'lp-result'; aside.id = 'lpResult'; aside.setAttribute('aria-label', 'Result');
    aside.innerHTML = RESULT_ASIDE;
    for (const type of ['load', 'error']) $('.rp-picks', aside).addEventListener(type, outputImageState, true);
    ($('#lpBrief', page) || page.lastElementChild).after(aside);
    const wide = savedResultWidth();
    if (wide) page.style.setProperty('--lp-result-width', `${wide}px`);
    mountResultResize(page, aside);
    if (typeof linesTranslateTree === 'function' && linesIsZh()) linesTranslateTree(aside);
  }
  paintResultPane(p, l, found, aside);
}
function resultPart(host, html) {
  if (host.dataset.h === html) return;
  const holder = document.createElement(host.tagName);
  holder.innerHTML = html;
  if (typeof linesTranslateTree === 'function' && linesIsZh()) linesTranslateTree(holder);
  morphChildren(host, holder);
  host.dataset.h = html; host.hidden = !html;
}
function paintResultPane(p, l, found, aside) {
  const look = resultPicked(l, found), screen = look.kind === 'page' ? resultScreenFor(found, look) : '';
  resultWidthFor(found);
  resultPart($('.rp-bar', aside), resultBarHTML(p, l, look, screen));
  resultPart($('.rp-picks', aside), resultPicksHTML(p, l, found.looks, look));
  resultPart($('.rp-foot', aside), resultPillHTML(p, l));
  const stage = $('.rp-stage', aside);
  if (look.kind === 'page') resultPage(stage, look, screen);
  else if (look.kind === 'deck') resultDeck(stage, p, look);
  else resultPicture(stage, p, l, look);
}
function resultNow() {
  const p = typeof project === 'function' ? project() : null, l = p && S.route?.view === 'line' ? lineById(p, S.route.line) : null;
  return l && $('#linePage') ? { p, l } : null;
}
function repaintResult() { const now = resultNow(); if (now) paintLineLifecycle(now.p, now.l); }

// ---------- The stage ----------
function resultStageStop() {
  clearTimeout(RESULT_PANE.timer); RESULT_PANE.timer = 0;
  RESULT_PANE.wall?.stop(); RESULT_PANE.wall = null; RESULT_PANE.deck = '';
}
function resultStageFor(stage, kind, key) {
  if (stage.dataset.kind === kind && stage.dataset.key === key) return false;
  resultStageStop();
  stage.dataset.kind = kind; stage.dataset.key = key;
  stage.textContent = ''; stage.scrollTop = 0;
  return true;
}
// A page runs in one sandboxed frame. A newer version of it loads behind the one on show and takes its place once it is there.
function resultPage(stage, look, screen) {
  if (resultStageFor(stage, 'page', look.o.path)) stage.innerHTML = '<div class="rp-screen"><div class="rp-glass"></div></div>';
  const box = $('.rp-screen', stage), glass = $('.rp-glass', box);
  if (box.dataset.screen !== screen) { box.dataset.screen = screen; fitResult(); }
  if (glass.dataset.url === look.url) return;
  glass.dataset.url = look.url;
  clearTimeout(RESULT_PANE.timer);
  // The conversation is drawn first; a file that is being written is not loaded again for every save.
  const wait = Math.max(0, RESULT_PANE.swapped + RESULT_SWAP_MS - Date.now());
  RESULT_PANE.timer = setTimeout(() => {
    RESULT_PANE.timer = 0;
    if (!glass.isConnected || glass.dataset.url !== look.url) return;
    if ($('iframe', glass)) RESULT_PANE.swapped = Date.now();
    for (const old of $$('iframe:not(.is-on)', glass)) old.remove();
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('allow', "focus-without-user-activation 'none'");
    frame.referrerPolicy = 'no-referrer';
    frame.title = look.o.title || 'Result';
    frame.addEventListener('load', () => {
      if (!frame.isConnected) return;
      frame.classList.add('is-on');
      for (const old of $$('iframe', glass)) if (old !== frame) old.remove();
    }, { once:true });
    frame.src = look.url;
    glass.append(frame);
  }, $('iframe', glass) ? wait : 0);
}
function resultDeck(stage, p, look) {
  const key = `${look.source}:${look.rev}`;
  resultStageFor(stage, 'deck', look.source);
  if (RESULT_PANE.deck === key) return;
  RESULT_PANE.deck = key;
  const place = slides => slides.map((s, i) => deckSlideHTML(i, slides.length, s.title, ` data-act="open-deck" data-canvas="${esc(look.source)}"`)).join('');
  if (!stage.firstChild) stage.innerHTML = place(Array.from({ length:look.slides }, () => ({ title:'' })));
  deckOf(p, look.source).then(deck => {
    if (!stage.isConnected || RESULT_PANE.deck !== key || !deck.slides?.length) return;
    RESULT_PANE.wall?.stop();
    const top = stage.scrollTop;
    stage.innerHTML = place(deck.slides);
    stage.scrollTop = top;
    if (typeof linesTranslateTree === 'function' && linesIsZh()) linesTranslateTree(stage);
    RESULT_PANE.wall = deckWall(stage, deck.slides);
  }).catch(() => { if (RESULT_PANE.deck === key) RESULT_PANE.deck = ''; });
}
function resultPicture(stage, p, l, look) {
  resultStageFor(stage, 'pic', look.o.path);
  let button = $('.rp-pic', stage);
  if (!button) { stage.innerHTML = `<button type="button" class="rp-pic" ${outOpenAttrs(p, l, look.o)} aria-label="Open large"><img alt="" decoding="async"></button>`; button = $('.rp-pic', stage); }
  const img = $('img', button);
  if (img.getAttribute('src') !== look.url) { img.src = look.url; img.alt = look.o.title || ''; }
}
// A screen keeps its shape and gets smaller with its column. In a very low window less of the page is shown instead.
function fitResult() {
  const stage = $('#lpResult .rp-stage'), box = stage && $('.rp-screen', stage), screen = box && RESULT_SCREENS[box.dataset.screen];
  if (!screen) return;
  const style = getComputedStyle(stage), w = stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight), h = stage.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  if (w <= 0 || h <= 0) return;
  const inW = w - 2 * screen.edge, inH = h - 2 * screen.edge, wide = Math.min(1, inW / screen.w);
  const k = Math.min(wide, Math.max(inH / screen.h, Math.min(screen.least, wide))), tall = Math.min(screen.h, Math.round(inH / k));
  box.style.width = `${Math.round(screen.w * k) + 2 * screen.edge}px`;
  box.style.height = `${Math.round(tall * k) + 2 * screen.edge}px`;
  box.style.setProperty('--rp-w', `${screen.w}px`); box.style.setProperty('--rp-h', `${tall}px`); box.style.setProperty('--rp-k', String(k));
}

// ---------- Its width, and the room for it ----------
// A phone needs a narrow column, everything else a wide one. What the Task opens with settles it, and the screen you pick for that, so the
// words beside it hold still while you look at one thing after another.
function resultWidthFor(found) {
  const first = resultFirst(found);
  $('#linePage')?.classList.toggle('is-result-phone', first.kind === 'page' && resultScreenFor(found, first) === 'phone');
}
function savedResultWidth() {
  try { const w = Number(localStorage.getItem(RESULT_WIDTH_KEY)); return Number.isFinite(w) && w >= RESULT_MIN ? Math.round(w) : 0; } catch { return 0; }
}
function mountResultResize(page, aside) {
  new ResizeObserver(fitResult).observe($('.rp-stage', aside));
  const handle = $('.rp-resize', aside);
  handle.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    handle.setPointerCapture?.(e.pointerId);
    const startX = e.clientX, startW = aside.clientWidth, most = Math.floor(page.clientWidth * .6);
    let next = 0;
    page.classList.add('is-resizing-result');
    const move = ev => { next = Math.round(Math.min(most, Math.max(RESULT_MIN, startW + startX - ev.clientX))); page.style.setProperty('--lp-result-width', `${next}px`); };
    const up = () => {
      page.classList.remove('is-resizing-result');
      handle.removeEventListener('pointermove', move);
      try { if (next) localStorage.setItem(RESULT_WIDTH_KEY, String(next)); } catch {}
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('lostpointercapture', up, { once:true });
  });
  handle.addEventListener('dblclick', () => {
    page.style.removeProperty('--lp-result-width');
    try { localStorage.removeItem(RESULT_WIDTH_KEY); } catch {}
  });
}
// The window, the sidebar and the outline change the room without a repaint of the Task.
function watchResultRoom(page) {
  if (page._resultRoom || typeof ResizeObserver === 'undefined') return;
  page._resultRoom = true;
  let timer = 0, had = resultPaneRoom(resultNow()?.l, page);
  new ResizeObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const now = resultNow();
      if (!now || !page.isConnected) return;
      const room = resultPaneRoom(now.l, page);
      if (room !== had) { had = room; paintLineLifecycle(now.p, now.l); }
    }, 120);
  }).observe(page);
}

function setResultClosed(closed) {
  RESULT_PANE.closed = closed;
  try { if (closed) localStorage.setItem(RESULT_CLOSED_KEY, '1'); else localStorage.removeItem(RESULT_CLOSED_KEY); } catch {}
  repaintResult();
  $(closed ? '#lpHead .lp-result-show' : '#lpResult [data-act="result-close"]')?.focus?.({ preventScroll:true });
}
ACT['result-close'] = () => setResultClosed(true);
ACT['result-show'] = () => setResultClosed(false);
ACT['result-pick'] = el => { const now = resultNow(); if (!now) return; RESULT_PANE.picked.set(now.l.id, el.dataset.path); repaintResult(); };
ACT['result-screen'] = el => {
  const stage = $('#lpResult .rp-stage'); if (!stage?.dataset.key) return;
  RESULT_PANE.screens.set(stage.dataset.key, el.dataset.screen); repaintResult();
};
const resultShowHTML = () => `<button type="button" class="icon-btn lp-result-show" data-act="result-show" aria-label="Show the result" title="Show the result">${ic('panel', 18)}</button>`;
// More's tile for it: only while there is a result to show.
function resultTile() {
  const page = $('#linePage'), on = Boolean(page?.classList.contains('has-result'));
  if (!on && !page?.classList.contains('can-result')) return [];
  const words = on ? 'Hide the result' : 'Show the result';
  return [{ label:'Result', icon:'eye', checked:on, title:words, ariaLabel:words, fn:() => setResultClosed(on) }];
}
