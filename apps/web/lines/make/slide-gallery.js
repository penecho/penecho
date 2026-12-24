// The gallery of slide designs.
// ---------- Interactive 5-Slide PPT Template Gallery (#lightbox, below top bar) ----------
const SLIDE_GALLERY_LIST = () => MAKES.slides.kinds.filter(k => k.id !== 'auto');
function slideTemplatePages(cur) {
  if (Array.isArray(cur?.slides) && cur.slides.length) return cur.slides;
  return cur?.custom ? ['Slide 1'] : ['Cover', 'Visual', 'Narrative', 'Visual + Text', 'Framework'];
}
function slideGallerySyncUse(b) {
  if (!b || !slideGal) return;
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const form = slideGal.formKey ? liveBox(slideGal.formKey) : null, mk = form ? makeBox(form)?.flags?.make : null;
  const pal = slidePalette(slideGal.sub, slideGal.color);
  const picked = Boolean(mk && mk.kind === 'slides' && mk.sub === slideGal.sub && (!pal || !mk.color || mk.color === pal.id));
  const btn = b.querySelector('[data-act="slide-gal-use"]');
  if (btn) btn.innerHTML = `${picked ? `${ic('check', 14)} ` : ''}${esc(tr(picked ? 'Selected' : (form ? 'Use template' : 'Use in new task')))}`;
}
function slideGallerySyncPage(b, page) {
  if (!b || !slideGal) return;
  const total = Math.max(1, Number(slideGal.total) || 5);
  slideGal.slide = Math.max(1, Math.min(total, Number(page) || 1));
  b.querySelectorAll('[data-act="slide-gal-go"]').forEach(btn => {
    const on = Number(btn.dataset.slide) === slideGal.slide;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
  });
  const count = b.querySelector('.sg-page-count');
  if (count) count.textContent = `${slideGal.slide} / ${total}`;
  b.querySelector('[data-act="slide-gal-go"].on')?.scrollIntoView?.({ block:'nearest', inline:'nearest' });
}
function renderSlideGallery() {
  const b = $('#lightbox');
  if (!b || !slideGal) return;
  const list = SLIDE_GALLERY_LIST();
  const cur = list.find(k => k.id === slideGal.sub) || list[0];
  if (!cur) return;
  slideGal.sub = cur.id;
  const pals = slidePalettes(cur.id);
  const pal = slidePalette(cur.id, slideGal.color);
  slideGal.color = pal?.id || '';
  if (pal) QS_CARD_COLOR[qsColorKey('slides', cur.id)] = pal.id;
  const slideNames = slideTemplatePages(cur);
  const totalSlides = slideNames.length;
  slideGal.total = totalSlides;
  const slideNum = Math.max(1, Math.min(totalSlides, Number(slideGal.slide) || 1));
  slideGal.slide = slideNum;
  const idx = list.indexOf(cur);
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const form = slideGal.formKey ? liveBox(slideGal.formKey) : null, mk = form ? makeBox(form)?.flags?.make : null;
  const picked = Boolean(mk && mk.kind === 'slides' && mk.sub === cur.id && (!pal || !mk.color || mk.color === pal.id));
  const frameParts = [`embed=1`, `slide=${slideNum}`];
  if (pal) frameParts.push(`palette=${encodeURIComponent(pal.id)}`);
  if (cur.custom && cur.updatedAt) frameParts.push(`v=${encodeURIComponent(String(cur.updatedAt))}`);
  const frameSrc = `${SLIDE_HTML(cur.id)}?${frameParts.join('&')}`;
  const prevRail = b.querySelector('.uit-rail');
  const railScroll = prevRail ? { top:prevRail.scrollTop, left:prevRail.scrollLeft } : null;
  const frameBg = pal?.swatches?.[0] ? ` style="background:${esc(pal.swatches[0])}"` : '';
  const canCustom = customSlideTemplatesHere();
  const embed = typeof EMBED !== 'undefined' && EMBED;
  const customActions = canCustom && cur.custom
    ? `<button type="button" class="icon-btn" data-act="slide-tpl-edit" data-sub="${esc(cur.id)}" title="${esc(tr('Edit template'))}" aria-label="${esc(tr('Edit template'))}">${ic('pen', 15)}</button><button type="button" class="icon-btn" data-act="slide-tpl-delete" data-sub="${esc(cur.id)}" title="${esc(tr('Delete template'))}" aria-label="${esc(tr('Delete template'))}">${ic('trash', 15)}</button>`
    : '';
  const manageAction = !embed && !(typeof HOSTED !== 'undefined' && HOSTED)
    ? `<button type="button" class="btn sm" data-act="open-slides" data-sub="${esc(cur.id)}" title="${esc(tr('Manage in Helpers'))}">${esc(tr('Manage in Helpers'))}</button>`
    : '';
  const railAdd = canCustom
    ? `<button type="button" class="uit-rail-add" data-act="slide-tpl-add">${ic('plus', 14)}<span>${esc(tr('Add template'))}</span></button>`
    : '';
  const badgeText = totalSlides === 5 ? tr('5 slides · 16:9') : `${totalSlides} ${totalSlides === 1 ? 'slide' : 'slides'} · 16:9`;
  b.innerHTML = `<div class="uit-modal is-slides" role="dialog" aria-modal="true" aria-label="${esc(tr('Slide templates'))}">
    <header class="uit-head">
      <div class="uit-title">
        <span class="uit-cat">${ic('slides', 13)}<span>${esc(tr('Slides'))}</span></span>
        <strong>${esc(cur.custom ? cur.label : tr(cur.label))}</strong>
        ${cur.custom ? `<span class="uit-item-badge">${esc(tr('Yours'))}</span>` : ''}
        ${cur.usage ? `<span class="uit-refs">${esc(cur.usage)}</span>` : ''}
        <span class="uit-count">${idx + 1} / ${list.length}</span>
      </div>
      <div class="uit-actions">
        <span class="uit-live-badge" title="${esc(tr('5-slide interactive 16:9 deck preview'))}"><i aria-hidden="true"></i><span>${esc(badgeText)}</span></span>
        <button type="button" class="icon-btn" data-act="slide-gal-step" data-d="-1" title="${esc(tr('Previous template'))}" aria-label="${esc(tr('Previous template'))}">${ic('left', 16)}</button>
        <button type="button" class="icon-btn" data-act="slide-gal-step" data-d="1" title="${esc(tr('Next template'))}" aria-label="${esc(tr('Next template'))}">${ic('right', 16)}</button>
        ${customActions}
        ${manageAction}
        <button type="button" class="btn sm primary" data-act="slide-gal-use">${picked ? `${ic('check', 14)} ` : ''}${esc(tr(picked ? 'Selected' : (form ? 'Use template' : 'Use in new task')))}</button>
        <button type="button" class="icon-btn" data-act="lb-close" title="${esc(tr('Close'))}" aria-label="${esc(tr('Close'))}">${ic('x', 16)}</button>
      </div>
    </header>
    <div class="uit-body">
      <nav class="uit-rail" aria-label="${esc(tr('Slide templates'))}">
        ${railAdd}
        ${list.map(k => `<button type="button" class="uit-item${k.id === cur.id ? ' on' : ''}" data-act="slide-gal-pick" data-sub="${k.id}" aria-current="${k.id === cur.id ? 'true' : 'false'}"><span class="uit-thumb">${slideTemplateArtHTML(k.id, { card:false })}</span><span class="uit-item-meta"><strong>${esc(k.custom ? k.label : tr(k.label))}${k.custom ? `<span class="uit-item-badge">${esc(tr('Yours'))}</span>` : ''}</strong>${k.usage ? `<small>${esc(k.usage)}</small>` : ''}<span class="uit-dots" aria-hidden="true">${(k.palettes || []).map(p => `<i style="background:${p.swatches[3]}"></i>`).join('')}</span></span></button>`).join('')}
      </nav>
      <div class="uit-main">
        ${pals.length ? `<div class="uit-palettes" role="radiogroup" aria-label="${esc(tr('Color palette'))}"><span class="uit-pal-lbl">${esc(tr('Color palette'))}</span>${pals.map(p => {
          const on = pal?.id === p.id;
          return `<button type="button" class="uit-pal-btn${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-act="slide-gal-color" data-color="${p.id}"><span class="uit-pal-sw" aria-hidden="true"><i style="background:${p.swatches[0]}"></i><i style="background:${p.swatches[1]}"></i><i style="background:${p.swatches[3]}"></i></span><span>${esc(p.label)}</span></button>`;
        }).join('')}</div>` : ''}
        <div class="uit-stage is-slide-stage">
          <iframe class="uit-frame slide-gal-frame" src="${frameSrc}" sandbox="allow-scripts" title="${esc(cur.label)} slide preview"${frameBg}></iframe>
        </div>
        <div class="sg-pages" role="group" aria-label="${esc(tr('Deck pages'))}">
          <button type="button" class="sg-arrow" data-act="slide-gal-page" data-d="-1" title="${esc(tr('Previous slide'))}" aria-label="${esc(tr('Previous slide'))}"${totalSlides <= 1 ? ' disabled' : ''}>${ic('left', 14)}</button>
          <div class="sg-pills">
            ${slideNames.map((label, i) => {
              const n = i + 1, on = n === slideNum;
              return `<button type="button" class="sg-pill${on ? ' on' : ''}" data-act="slide-gal-go" data-slide="${n}" aria-pressed="${on}"><b>${n}</b><span>${esc(label)}</span></button>`;
            }).join('')}
          </div>
          <span class="sg-page-count">${slideNum} / ${totalSlides}</span>
          <button type="button" class="sg-arrow" data-act="slide-gal-page" data-d="1" title="${esc(tr('Next slide'))}" aria-label="${esc(tr('Next slide'))}"${totalSlides <= 1 ? ' disabled' : ''}>${ic('right', 14)}</button>
        </div>
      </div>
    </div>
  </div>`;
  b.hidden = false;
  const rail = b.querySelector('.uit-rail');
  if (rail && railScroll) { rail.scrollTop = railScroll.top; rail.scrollLeft = railScroll.left; }
  b.querySelector('.uit-item.on')?.scrollIntoView?.({ block:'nearest', inline:'nearest' });
}
function openSlideTemplateGallery(form, initialSub, from, initialColor = '', initialSlide = 1) {
  const b = $('#lightbox');
  if (!b) return;
  if (customSlideTemplatesHere() && (!CUSTOM_SLIDE_TPLS.loaded || CUSTOM_SLIDE_TPLS.error) && !CUSTOM_SLIDE_TPLS.promise) {
    void loadCustomSlideTemplates({ force:Boolean(CUSTOM_SLIDE_TPLS.error) });
  }
  const list = SLIDE_GALLERY_LIST();
  const c = form ? makeBox(form) : null;
  const fallback = c?.flags?.make?.kind === 'slides' && c.flags.make.sub !== 'auto' ? c.flags.make.sub : list[0]?.id || 'investor';
  const sub = list.some(k => k.id === initialSub) ? initialSub : fallback;
  const color = initialColor || (c?.flags?.make?.kind === 'slides' && c.flags.make.sub === sub ? (c.flags.make.color || '') : (QS_CARD_COLOR[qsColorKey('slides', sub)] || ''));
  const total = slideTemplatePages(makeKind('slides', sub)).length;
  mkLb = null;
  uiGal = null;
  CUSTOM_UI_TPLS.editor = null;
  CUSTOM_SLIDE_TPLS.editor = null;
  slideGal = { formKey:form?.dataset?.comp || '', sub, color:slidePalette(sub, color)?.id || '', slide:Math.max(1, Math.min(total, Number(initialSlide) || 1)), total, from };
  renderSlideGallery();
  b.addEventListener('penecho-lightbox-closed', () => {
    const back = slideGal?.from;
    slideGal = null;
    if (back?.isConnected) back.focus({ preventScroll:true });
  }, { once:true });
  b.querySelector('[data-act="slide-gal-use"]')?.focus({ preventScroll:true });
}
ACT['slide-preview'] = el => openSlideTemplateGallery(makeFormOf(el), el.dataset.sub, el, el.dataset.color || '');
ACT['slide-browse'] = el => openSlideTemplateGallery(makeFormOf(el), '', el);
ACT['slide-gal-pick'] = el => { if (!slideGal) return; slideGal.sub = el.dataset.sub; slideGal.color = slidePalette(slideGal.sub, QS_CARD_COLOR[qsColorKey('slides', slideGal.sub)] || '')?.id || ''; slideGal.slide = 1; renderSlideGallery(); };
ACT['slide-gal-color'] = el => {
  if (!slideGal) return;
  const pal = slidePalette(slideGal.sub, el.dataset.color);
  if (!pal) return;
  slideGal.color = pal.id;
  QS_CARD_COLOR[qsColorKey('slides', slideGal.sub)] = pal.id;
  const b = $('#lightbox'), frame = b?.querySelector('.slide-gal-frame');
  if (!b) return;
  b.querySelectorAll('.uit-pal-btn').forEach(btn => {
    const on = btn.dataset.color === pal.id;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-checked', String(on));
  });
  if (frame && pal.swatches?.[0]) frame.style.background = pal.swatches[0];
  try { frame?.contentWindow?.postMessage({ type:'penecho-slide-palette', palette:pal.id }, '*'); } catch {}
  slideGallerySyncUse(b);
};
ACT['slide-gal-go'] = el => {
  if (!slideGal) return;
  const total = Math.max(1, Number(slideGal.total) || 5);
  const n = Math.max(1, Math.min(total, Number(el.dataset.slide) || 1));
  const b = $('#lightbox'), frame = b?.querySelector('.slide-gal-frame');
  slideGallerySyncPage(b, n);
  try { frame?.contentWindow?.postMessage({ type:'penecho-slide-go', slide:n }, '*'); } catch {}
};
ACT['slide-gal-page'] = el => {
  if (!slideGal) return;
  const total = Math.max(1, Number(slideGal.total) || 5);
  const d = Number(el.dataset.d) || 1;
  const next = ((slideGal.slide - 1 + d + total) % total) + 1;
  ACT['slide-gal-go']({ dataset:{ slide:String(next) } });
};
ACT['slide-gal-step'] = el => {
  if (!slideGal) return;
  const list = SLIDE_GALLERY_LIST(), i = list.findIndex(k => k.id === slideGal.sub);
  const d = Number(el.dataset.d) || 1;
  slideGal.sub = list[(i + d + list.length) % list.length].id;
  slideGal.color = slidePalette(slideGal.sub, QS_CARD_COLOR[qsColorKey('slides', slideGal.sub)] || '')?.id || '';
  slideGal.slide = 1;
  renderSlideGallery();
};
ACT['slide-gal-use'] = () => {
  if (!slideGal) return;
  const { formKey, sub, color } = slideGal;
  slideGal.from = null;
  closeLightbox();
  const form = formKey ? liveBox(formKey) : null;
  if (form) {
    chooseMake(form, 'slides', sub, color);
    if (isQuickAddForm(form) && typeof qsSetAddOpen === 'function') qsSetAddOpen(false, { focus:true });
  } else {
    useTemplateInNewTask('slides', sub, color);
  }
};
