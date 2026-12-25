// The gallery of live examples.
// ---------- Interactive Live Showcase Gallery for Diagram, Explorer & Note card (#lightbox, below top bar) ----------
let mkLb = null;
function renderMakeLightbox() {
  const b = $('#lightbox');
  if (!b || !mkLb) return;
  const cat = MAKES[mkLb.kind];
  if (!cat) return;
  const list = cat.kinds.filter(k => k.id !== 'auto');
  const idx = Math.max(0, list.findIndex(k => k.id === mkLb.sub));
  const cur = list[idx];
  if (!cur) return;
  mkLb.sub = cur.id;
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const form = liveBox(mkLb.formKey), mk = form ? makeBox(form)?.flags?.make : null;
  const picked = Boolean(mk && mk.kind === mkLb.kind && mk.sub === cur.id);
  const prevRail = b.querySelector('.uit-rail');
  const railScroll = prevRail ? { top:prevRail.scrollTop, left:prevRail.scrollLeft } : null;
  const frameSrc = SHOWCASE_HTML(mkLb.kind, cur.id);
  b.innerHTML = `<div class="uit-modal qs-lb is-showcase" role="dialog" aria-modal="true" aria-labelledby="qsLbTitle">
    <header class="uit-head">
      <div class="uit-title">
        <span class="uit-cat">${ic(cat.icon, 13)}<span>${esc(tr(cat.label))}</span></span>
        <h2 class="uit-heading" id="qsLbTitle">${esc(tr(cur.label))}</h2>
        ${cur.sub ? `<span class="uit-refs">${esc(tr(cur.sub))}</span>` : ''}
        <span class="uit-count">${idx + 1} / ${list.length}</span>
      </div>
      <div class="uit-actions">
        <span class="uit-live-badge" title="${esc(tr('Interactive showcase — click and explore inside'))}"><i aria-hidden="true"></i><span>${esc(tr('Live showcase'))}</span></span>
        <button type="button" class="icon-btn" data-act="mk-lb-step" data-d="-1" title="${esc(tr('Previous template'))}" aria-label="${esc(tr('Previous template'))}">${ic('left', 16)}</button>
        <button type="button" class="icon-btn" data-act="mk-lb-step" data-d="1" title="${esc(tr('Next template'))}" aria-label="${esc(tr('Next template'))}">${ic('right', 16)}</button>
        <button type="button" class="btn sm primary" data-act="mk-lb-use">${picked ? `${ic('check', 14)} ` : ''}${esc(tr(picked ? 'Selected' : 'Use template'))}</button>
        <button type="button" class="icon-btn" data-act="lb-close" title="${esc(tr('Close'))}" aria-label="${esc(tr('Close'))}">${ic('x', 16)}</button>
      </div>
    </header>
    <div class="uit-body">
      <nav class="uit-rail" aria-label="${esc(tr(cat.label))}">
        ${list.map(k => `<button type="button" class="uit-item${k.id === cur.id ? ' on' : ''}" data-act="mk-lb-pick" data-sub="${k.id}" aria-current="${k.id === cur.id ? 'true' : 'false'}"><span class="uit-thumb"><img src="${SHOWCASE_ART(mkLb.kind, k.id)}" alt="" loading="lazy"></span><span class="uit-item-meta"><strong>${esc(tr(k.label))}</strong>${k.sub ? `<small>${esc(tr(k.sub))}</small>` : ''}</span></button>`).join('')}
      </nav>
      <div class="uit-main">
        <div class="uit-stage is-showcase-stage">
          <iframe class="uit-frame showcase-frame" src="${frameSrc}" sandbox="allow-scripts" title="${esc(cur.label)} live showcase"></iframe>
        </div>
        ${cur.desc ? `<footer class="sg-pages showcase-foot"><p class="showcase-desc">${esc(tr(cur.desc))}</p></footer>` : ''}
      </div>
    </div>
  </div>`;
  b.hidden = false;
  const rail = b.querySelector('.uit-rail');
  if (rail && railScroll) { rail.scrollTop = railScroll.top; rail.scrollLeft = railScroll.left; }
  b.querySelector('.uit-item.on')?.scrollIntoView?.({ block:'nearest', inline:'nearest' });
}
function openMakePreviewLightbox(form, kind, sub, from) {
  const b = $('#lightbox');
  if (!b || !form || !MAKES[kind]) return;
  if (kind === 'ui') { openUiTemplateGallery(form, sub, from); return; }
  if (kind === 'slides') { openSlideTemplateGallery(form, sub, from); return; }
  uiGal = null;
  slideGal = null;
  mkLb = { formKey:form.dataset.comp, kind, sub, from };
  renderMakeLightbox();
  b.addEventListener('penecho-lightbox-closed', () => {
    const back = mkLb?.from;
    mkLb = null;
    if (back?.isConnected) back.focus({ preventScroll:true });
  }, { once:true });
  b.querySelector('[data-act="mk-lb-use"]')?.focus({ preventScroll:true });
}
ACT['qs-preview-kind'] = el => openMakePreviewLightbox(makeFormOf(el), el.dataset.kind, el.dataset.sub, el);
ACT['mk-lb-pick'] = el => { if (!mkLb) return; mkLb.sub = el.dataset.sub; renderMakeLightbox(); };
ACT['mk-lb-step'] = el => {
  if (!mkLb) return;
  const list = MAKES[mkLb.kind]?.kinds.filter(k => k.id !== 'auto') || [];
  if (!list.length) return;
  const i = list.findIndex(k => k.id === mkLb.sub), d = Number(el.dataset.d) || 1;
  mkLb.sub = list[(i + d + list.length) % list.length].id;
  renderMakeLightbox();
};
ACT['mk-lb-use'] = () => {
  if (!mkLb) return;
  const { formKey, kind, sub } = mkLb;
  mkLb.from = null;
  closeLightbox();
  const form = liveBox(formKey);
  if (form) {
    chooseMake(form, kind, sub);
    if (isQuickAddForm(form) && typeof qsSetAddOpen === 'function') qsSetAddOpen(false, { focus:true });
  }
};
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', e => {
    if ($('#lightbox')?.hidden || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    if (uiGal && $('#lightbox > .uit-modal:not(.is-slides):not(.is-showcase):not(.uit-editor)')) {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); ACT['ui-gal-step']({ dataset:{ d:'-1' } }); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); ACT['ui-gal-step']({ dataset:{ d:'1' } }); }
    } else if (slideGal && $('#lightbox > .uit-modal.is-slides')) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); ACT['slide-gal-page']({ dataset:{ d:'-1' } }); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); ACT['slide-gal-page']({ dataset:{ d:'1' } }); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); ACT['slide-gal-step']({ dataset:{ d:'-1' } }); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); ACT['slide-gal-step']({ dataset:{ d:'1' } }); }
    } else if (mkLb && $('#lightbox > .qs-lb')) {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); ACT['mk-lb-step']({ dataset:{ d:'-1' } }); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); ACT['mk-lb-step']({ dataset:{ d:'1' } }); }
    }
  });
}
if (typeof addEventListener === 'function') {
  addEventListener('message', e => {
    const d = e?.data;
    if (!d || d.type !== 'penecho-slide-state') return;
    if (slideGal) {
      const b = $('#lightbox'), frame = b?.querySelector('.slide-gal-frame');
      if (b && !b.hidden && frame && (!e.source || e.source === frame.contentWindow)) {
        if (d.slide) slideGallerySyncPage(b, d.slide);
        return;
      }
    }
    const detail = $('#tplDetail-slides');
    const hFrame = detail?.querySelector('.tpl-frame');
    if (detail && hFrame && (!e.source || e.source === hFrame.contentWindow) && d.slide) {
      templateHelperSyncSlidePage(detail, d.slide);
    }
  });
}
// Tab puts the example in, when nothing is written yet.
function makeTab(form, e) {
  const c = makeBox(form), ta = $('.cmp-input', form);
  if (e.key !== 'Tab' || e.shiftKey || !c.flags.make || ta.value.trim()) return false;
  e.preventDefault();
  const m = c.flags.make, k = makeKind(m.kind, m.sub);
  ta.value = c.text = k.ex || MAKES[m.kind].ex;
  syncComposer(form);
  ta.setSelectionRange(ta.value.length, ta.value.length);
  return true;
}
