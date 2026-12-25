// A Line that begins from the quick box, and drawing over a picture.
// From Quick Start ("What should we work on?") into the Line it just started:
// the page never feels left behind — the prompt card morphs smoothly into the Ask while the
// Line's rail, header, Work card, live panel, and bottom composer glide smoothly into place around it.
function flightFromQuickStart(lineId) {
  if (reducedMotion()) return null;
  const qsRoot = $('#qsRoot'), viewEl = $('#view');
  const compEl = qsRoot && $('.qs-composer, .qs-dock > .composer', qsRoot);
  if (!qsRoot || !viewEl || !compEl || typeof viewEl.animate !== 'function') return null;
  const viewRect = flightRect(viewEl), compRect = flightRect(compEl);
  if (!viewRect?.width || !compRect?.width) return null;
  const heroEl = $('.qs-hero', qsRoot), heroRect = heroEl ? flightRect(heroEl) : null;
  const ctxEl = $('.qs-under-bar, .qs-context-bar', qsRoot), ctxRect = ctxEl ? flightRect(ctxEl) : null;
  const barEl = $('#projbar'), wasBareBar = Boolean(barEl?.classList?.contains('bare'));
  const barTitleEl = wasBareBar ? $('.projbar-title', barEl) : null, barTitleRect = barTitleEl ? flightRect(barTitleEl) : null;

  const stripIds = node => {
    node.removeAttribute('id');
    node.querySelectorAll?.('[id]').forEach(el => el.removeAttribute('id'));
  };
  const stage = document.createElement('div');
  stage.className = 'fly-ghost qs-fly-stage';
  stage.inert = true;
  stage.style.cssText = `position:fixed;left:${viewRect.left}px;top:${viewRect.top}px;width:${viewRect.width}px;height:${viewRect.height}px;overflow:hidden;pointer-events:none;z-index:38;`;

  const placePart = (src, rect, cls = '') => {
    if (!src || !rect || !rect.width || !rect.height) return null;
    const g = src.cloneNode(true);
    stripIds(g);
    if (cls) g.classList.add(...cls.split(' ').filter(Boolean));
    g.style.position = 'absolute';
    g.style.left = `${rect.left - viewRect.left}px`;
    g.style.top = `${rect.top - viewRect.top}px`;
    g.style.width = `${rect.width}px`;
    g.style.height = `${rect.height}px`;
    g.style.margin = '0';
    g.style.boxSizing = 'border-box';
    stage.append(g);
    return g;
  };

  const ctxGhost = placePart(ctxEl, ctxRect, 'qs-fly-part');
  const heroGhost = placePart(heroEl, heroRect, 'qs-fly-part');
  const compGhost = placePart(compEl, compRect, 'qs-fly-part qs-fly-comp qs-composer');
  if (compGhost) {
    compGhost.removeAttribute('data-comp');
    const srcTa = $('textarea', compEl), dstTa = $('textarea', compGhost);
    if (srcTa && dstTa) {
      dstTa.value = srcTa.value;
      dstTa.style.height = `${flightRect(srcTa).height || srcTa.offsetHeight}px`;
      dstTa.scrollTop = srcTa.scrollTop;
    }
    compGhost.querySelectorAll?.('img').forEach(img => img.classList.add('is-loaded'));
  }

  let barGhost = null;
  if (barTitleEl && barTitleRect && barTitleRect.width > 0) {
    barGhost = barTitleEl.cloneNode(true);
    stripIds(barGhost);
    barGhost.classList.add('fly-ghost', 'qs-bar-ghost');
    barGhost.inert = true;
    barGhost.style.cssText = `position:fixed;left:${barTitleRect.left}px;top:${barTitleRect.top}px;width:${barTitleRect.width}px;height:${barTitleRect.height}px;margin:0;pointer-events:none;z-index:42;display:flex;align-items:center;`;
    document.body.append(barGhost);
    flightCleanups.push(() => barGhost.remove());
  }

  document.body.append(stage);
  flightCleanups.push(() => stage.remove());

  return () => {
    const page = $('#linePage');
    if (!page) { cleanFlight(); return; }
    S.flying = true;
    S.flyMissed = false;
    if (typeof zoomEnds === 'number') zoomEnds = Math.max(zoomEnds, performance.now() + 620);
    const anims = [];
    const play = (el, keyframes, opts) => {
      if (!el?.animate) return null;
      const a = el.animate(keyframes, opts);
      anims.push(a);
      return a;
    };
    let done = false, timer = 0;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      for (const a of anims) { try { a.cancel(); } catch {} }
      page.classList.remove('qs-entering');
      cleanFlight();
      S.flying = false;
      S.flightEnd = null;
      if (S.flyMissed) {
        S.flyMissed = false;
        refreshAfterChange();
        pollActivity();
      }
    };
    S.flightEnd = finish;
    page.classList.add('qs-entering');

    const EASE_OUT_EXPO = 'cubic-bezier(.16, 1, .3, 1)';
    const EASE_SOFT = 'cubic-bezier(.22, 1, .36, 1)';

    // 1. The New page's hero, context strip, and standalone bar title clear away on the same canvas.
    play(heroGhost, [
      { opacity:1, transform:'translate3d(0,0,0) scale(1)' },
      { opacity:0, transform:'translate3d(0,-28px,0) scale(.95)' },
    ], { duration:190, easing:'cubic-bezier(.4, 0, .2, 1)', fill:'forwards' });
    play(ctxGhost, [
      { opacity:1, transform:'translate3d(0,0,0) scale(1)' },
      { opacity:0, transform:'translate3d(0,-14px,0) scale(.975)' },
    ], { duration:150, easing:'cubic-bezier(.4, 0, .2, 1)', fill:'forwards' });
    play(barGhost, [
      { opacity:1, transform:'translate3d(0,0,0)' },
      { opacity:0, transform:'translate3d(-10px,0,0)' },
    ], { duration:125, easing:'ease-out', fill:'forwards' });
    if (wasBareBar && $('#projbar')) {
      $$('#projbar .project-name, #projbar .subnav, #projbar .bar-right').forEach((el, i) => {
        play(el, [
          { opacity:0, transform:'translate3d(8px,0,0)' },
          { opacity:1, transform:'translate3d(0,0,0)' },
        ], { duration:300, delay:95 + i * 25, easing:EASE_SOFT, fill:'backwards' });
      });
    }

    // 2. Hero continuity: pic 1's composer and pic 2's Ask travel on the EXACT same easing curve and vector,
    // so your words stay locked together as the white composer card seamlessly morphs into the Ask bubble.
    const thread = $('#lpThread', page);
    const askEl = thread && $('.lp-ask, .lp-note, [data-step]', thread);
    const askRect = askEl ? flightRect(askEl) : null;
    if (askEl && askRect && askRect.width > 0) {
      const dx = clamp(compRect.left - askRect.left, -260, 260);
      const dy = clamp(compRect.top - askRect.top, -220, 420);
      const cmpBar = compGhost && $('.qs-cmp-bar, .cmp-bar', compGhost);
      play(cmpBar, [{ opacity:1 }, { opacity:0 }], { duration:90, easing:'ease-out', fill:'forwards' });
      play(compGhost, [
        { opacity:1, transform:'translate3d(0,0,0) scale(1)' },
        { opacity:0.45, offset:0.24, transform:`translate3d(${(-dx * 0.56).toFixed(1)}px,${(-dy * 0.56).toFixed(1)}px,0) scale(.985)` },
        { opacity:0, offset:0.44, transform:`translate3d(${(-dx * 0.84).toFixed(1)}px,${(-dy * 0.84).toFixed(1)}px,0) scale(.98)` },
        { opacity:0, transform:`translate3d(${(-dx).toFixed(1)}px,${(-dy).toFixed(1)}px,0) scale(.98)` },
      ], { duration:440, easing:EASE_OUT_EXPO, fill:'forwards' });
      play(askEl, [
        { opacity:0, transform:`translate3d(${dx.toFixed(1)}px,${dy.toFixed(1)}px,0) scale(1.01)` },
        { opacity:0.65, offset:0.24, transform:`translate3d(${(dx * 0.44).toFixed(1)}px,${(dy * 0.44).toFixed(1)}px,0) scale(1.004)` },
        { opacity:1, offset:0.46, transform:`translate3d(${(dx * 0.16).toFixed(1)}px,${(dy * 0.16).toFixed(1)}px,0) scale(1)` },
        { opacity:1, transform:'translate3d(0,0,0) scale(1)' },
      ], { duration:440, easing:EASE_OUT_EXPO, fill:'backwards' });
      const askKl = askEl.previousElementSibling?.classList?.contains('lp-kl') ? askEl.previousElementSibling : null;
      play(askKl, [
        { opacity:0, transform:'translate3d(0,12px,0)' },
        { opacity:1, transform:'translate3d(0,0,0)' },
      ], { duration:300, delay:145, easing:EASE_SOFT, fill:'backwards' });
    } else {
      play(compGhost, [
        { opacity:1, transform:'translate3d(0,0,0) scale(1)' },
        { opacity:0, transform:'translate3d(0,-18px,0) scale(.97)' },
      ], { duration:220, easing:'ease-out', fill:'forwards' });
    }

    const dockEl = $('.lp-dock', page), dockRect = dockEl ? flightRect(dockEl) : null;
    if (dockEl && dockRect && dockRect.height > 0) {
      const dockDy = clamp(compRect.top - dockRect.top, -170, -24);
      play(dockEl, [
        { opacity:0, transform:`translate3d(0,${dockDy.toFixed(1)}px,0) scale(.985)` },
        { opacity:1, transform:'translate3d(0,0,0) scale(1)' },
      ], { duration:450, delay:115, easing:EASE_OUT_EXPO, fill:'backwards' });
    }

    // 3. Pic 2's workspace panels glide smoothly outward from the edges & underneath the Ask.
    play($('#lpSide', page), [
      { opacity:0, transform:'translate3d(-26px,0,0)' },
      { opacity:1, transform:'translate3d(0,0,0)' },
    ], { duration:400, delay:65, easing:EASE_OUT_EXPO, fill:'backwards' });
    play($('#lpHead', page), [
      { opacity:0, transform:'translate3d(0,-18px,0)' },
      { opacity:1, transform:'translate3d(0,0,0)' },
    ], { duration:370, delay:60, easing:EASE_OUT_EXPO, fill:'backwards' });
    for (const el of [$('#lpFilters', page), $('#lpSubLines', page)]) {
      if (el && !el.hidden) {
        play(el, [
          { opacity:0, transform:'translate3d(0,-8px,0)' },
          { opacity:1, transform:'translate3d(0,0,0)' },
        ], { duration:310, delay:140, easing:EASE_SOFT, fill:'backwards' });
      }
    }
    if (thread) {
      let afterAsk = !askEl, idx = 0;
      for (const child of [...thread.children]) {
        if (child === askEl) { afterAsk = true; continue; }
        if (!afterAsk || child.id === 'lpAsks' && !child.children.length) continue;
        play(child, [
          { opacity:0, transform:'translate3d(0,22px,0) scale(.985)' },
          { opacity:1, transform:'translate3d(0,0,0) scale(1)' },
        ], { duration:420, delay:Math.min(280, 145 + idx * 35), easing:EASE_OUT_EXPO, fill:'backwards' });
        idx += 1;
      }
    }
    const panel = $('#lpPanel', page);
    if (panel && !panel.hidden) {
      play(panel, [
        { opacity:0, transform:'translate3d(44px,0,0) scale(.99)' },
        { opacity:1, transform:'translate3d(0,0,0) scale(1)' },
      ], { duration:470, delay:135, easing:EASE_OUT_EXPO, fill:'backwards' });
    }

    timer = setTimeout(finish, 660);
    if (anims.length) Promise.allSettled(anims.map(a => a.finished)).then(finish);
    else finish();
  };
}

// ---------- Draw on any Markdown file. Your marks become a picture with your words. ----------
const marksFor = key => S.marks[key] ||= [];
function currentMarks() {
  const r = S.route;
  if (r.view === 'markup') return marksFor(`doc:${r.doc}`);
  return null;
}
function unsentMarks() { const m = currentMarks(); return m ? m.filter(x => !x.sent).length : 0; }
async function marksPicture(l, dir, marks) {
  const raster = await rasterize(marksDataUri(marks));
  const saved = await api(`${pathFor(project().id)}/upload?dir=${encodeURIComponent(dir)}&name=my-marks.png`, { method:'POST', raw:new Blob([raster.bytes], { type:'image/png' }) });
  marks.forEach(m => { m.sent = true; });
  return { path:saved.path, name:'My marks' };
}
ACT['toggle-side'] = () => { S.sideHidden = !S.sideHidden; $('.step-body')?.classList.toggle('side-hidden', S.sideHidden); setTimeout(() => SHEET?.fit(), 0); };
function markupHTML(p, r) {
  const doc = docById(r.doc, p);
  if (!doc) { loadDoc(p, r.doc).then(() => { if (S.route.view === 'markup') render(); }).catch(error => toast(error.message)); return '<div class="page"><p class="empty-line">Opening…</p></div>'; }
  return `<div class="step-page markup-page" id="stepPage">
    <header class="step-top">
      ${typeof historyHTML === 'function' ? historyHTML() : ''}
      <button type="button" class="ghost back" data-act="markup-back">${ic('left', 17)}<span>${esc(doc.path.split('/').pop())}</span></button>
      <div class="step-path"><strong class="markup-title">Draw on this file, then say what should change</strong></div>
      <div class="step-acts"><button type="button" class="icon-btn" data-act="toggle-side" aria-label="Show or hide the panel" title="Show or hide the panel">${ic('panel', 19)}</button></div>
    </header>
    <div class="step-body ${S.sideHidden ? 'side-hidden' : ''}">
      <div class="sheet-wrap" id="sheetWrap"><div class="sheet-stage"><div class="sheet-content" style="width:900px" id="sheetContent"><div class="sc sc-doc">${renderMd(doc.md, p, { compact:true, doc })}</div></div><svg class="ink-layer" aria-hidden="true"></svg><div class="note-layer"></div></div>${dockHTML()}</div>
      <aside class="step-side" aria-label="Feedback"><div class="side-scroll" id="sideScroll"><div class="side-head"><h2>Your marks</h2></div><p class="side-why plain">They are saved as a picture, linked from this file, with your words.</p></div><div class="side-composer">${composerHTML('markup-' + doc.path, { placeholder:'What should change?', on:'markup' })}</div></aside>
    </div>
  </div>`;
}
function mountMarkup(p, r) {
  if (!$('#sheetWrap')) return;
  SHEET?.destroy();
  SHEET = new Sheet($('#sheetWrap'), { marks:currentMarks(), tool:'pen', onChange:() => syncComposer($('.side-composer .composer')) });
}
ACT['draw-doc'] = el => go({ view:'markup', doc:el.dataset.doc }, { from:el });
ACT['markup-back'] = () => openDoc(S.route.doc, null, { back:true });
SEND.markup = async ({ text, files }) => {
  const p = project(), doc = await loadDoc(p, S.route.doc, { force:true }), l = lineOfDoc(p, doc), marks = (currentMarks() || []).filter(m => !m.sent);
  // Find which section the marks sit on, so the words point at the right place.
  let where = '';
  if (marks.length) {
    const top = marksBounds(marks).y, hit = $$('#sheetContent .md-sec').filter(x => x.offsetTop <= top + 8).pop();
    if (hit) where = `On "${$('.md-h2', hit).textContent}": `;
  }
  const words = where + (text || 'See my marks.');
  const picture = marks.length ? await marksPicture(l, l ? `files/${l.slug}` : 'files', marks) : null;
  if (l) await sendFeedback(l, { text:words, files, picture });
  else {
    const refs = files.length ? await uploadFiles(p, files, 'files') : [];
    await saveDoc(p, doc, appendedMd(doc, words, picture ? [...refs, { path:picture.path, name:'my-marks.png' }] : refs));
    await loadState(p.id, { force:true });
  }
  openDoc(doc.path, null, { back:true });
};

// ---------- Grouped Task cards, Helper proof, and persistent Brief ----------
const LINE_LIFE = {
  cache:new Map(),
  docs:new Map(),
  mode:'',
  line:'',
  arg:'',
  openTasks:new Map(),
  historyOpen:new Set(),
  wfHelperTab:new Map(),
  wfChangeMenuKey:'',
  wfChangeBusy:new Set(),
  rateAdjust:new Set(),
  askExpanded:new Set(),
  stepsOpen:new Map(),
  studyTailOpen:new Set(),
  subWhyOpen:new Map(),
  subFilter:new Map(),
  findingsListOpen:new Map(),
  findingDetailOpen:new Set(),
  roundIssuesOpen:new Set(),
  fixBusy:new Set(),
  resultExpanded:new Set(),
  nextDismissed:new Map(),
  nextBusy:new Set(),
  footnotesOpen:new Set(),
  declineChips:new Map(),
  declineNotes:new Map(),
  copiedKey:'',
  copiedTimer:null,
  briefHidden:true,
  recallOpen:new Set(),
  recallLastSeg:new Map(),
  recallOpenFrom:new Map(),
  recallReader:null,
  recallReaderFrom:null,
  missingDocs:new Map(),
  forgotMems:new Set(),
  seenRunningRuns:new Set(),
  settlingRecall:new Set(),
  recallItems:new Map(),
};
const NEXT_DISMISSED_KEY = 'penecho-next-dismissed';
function loadNextDismissedStore() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = JSON.parse(localStorage.getItem(NEXT_DISMISSED_KEY) || '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch { return {}; }
}
function isNextDismissed(lineId, key) {
  if (!lineId || !key) return false;
  if (LINE_LIFE.nextDismissed.get(lineId) === key) return true;
  const saved = loadNextDismissedStore()[lineId];
  if (saved === key) { LINE_LIFE.nextDismissed.set(lineId, key); return true; }
  return false;
}
