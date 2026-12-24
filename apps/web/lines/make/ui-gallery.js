// The gallery of page designs.
// ---------- Interactive UI Design Template Gallery (#lightbox, below top bar) ----------
const UI_GALLERY_LIST = () => MAKES.ui.kinds.filter(k => k.id !== 'auto');
let uiGal = null;
let slideGal = null;
function uiGallerySyncUse(b) {
  if (!b || !uiGal) return;
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const form = uiGal.formKey ? liveBox(uiGal.formKey) : null, mk = form ? makeBox(form)?.flags?.make : null;
  const pal = uiPalette(uiGal.sub, uiGal.color);
  const picked = Boolean(mk && mk.kind === 'ui' && mk.sub === uiGal.sub && (!pal || !mk.color || mk.color === pal.id));
  const btn = b.querySelector('[data-act="ui-gal-use"]');
  if (btn) btn.innerHTML = `${picked ? `${ic('check', 14)} ` : ''}${esc(tr(picked ? 'Selected' : (form ? 'Use template' : 'Use in new task')))}`;
}
function renderUiGallery() {
  const b = $('#lightbox');
  if (!b || !uiGal) return;
  const list = UI_GALLERY_LIST();
  const cur = list.find(k => k.id === uiGal.sub) || list[0];
  if (!cur) return;
  uiGal.sub = cur.id;
  const pals = uiPalettes(cur.id);
  const pal = uiPalette(cur.id, uiGal.color);
  uiGal.color = pal?.id || '';
  if (pal) QS_CARD_COLOR[qsColorKey('ui', cur.id)] = pal.id;
  const idx = list.indexOf(cur);
  const vp = uiGal.vp === 'phone' ? 'phone' : uiGal.vp === 'tablet' ? 'tablet' : 'desktop';
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const form = liveBox(uiGal.formKey), mk = form ? makeBox(form)?.flags?.make : null;
  const picked = Boolean(mk && mk.kind === 'ui' && mk.sub === cur.id && (!pal || !mk.color || mk.color === pal.id));
  const frameParts = [];
  if (pal) frameParts.push(`palette=${encodeURIComponent(pal.id)}`);
  if (cur.custom && cur.updatedAt) frameParts.push(`v=${encodeURIComponent(String(cur.updatedAt))}`);
  const frameSrc = `${UI_TEMPLATE_HTML(cur.id)}${frameParts.length ? `?${frameParts.join('&')}` : ''}`;
  const prevRail = b.querySelector('.uit-rail');
  const railScroll = prevRail ? { top:prevRail.scrollTop, left:prevRail.scrollLeft } : null;
  const frameBg = pal?.swatches?.[0] ? ` style="background:${esc(pal.swatches[0])}"` : '';
  const canCustom = customUiTemplatesHere();
  const embed = typeof EMBED !== 'undefined' && EMBED;
  const customActions = canCustom && cur.custom
    ? `<button type="button" class="icon-btn" data-act="ui-tpl-edit" data-sub="${esc(cur.id)}" title="${esc(tr('Edit template'))}" aria-label="${esc(tr('Edit template'))}">${ic('pen', 15)}</button><button type="button" class="icon-btn" data-act="ui-tpl-delete" data-sub="${esc(cur.id)}" title="${esc(tr('Delete template'))}" aria-label="${esc(tr('Delete template'))}">${ic('trash', 15)}</button>`
    : '';
  const manageAction = !embed
    ? `<button type="button" class="btn sm" data-act="open-ui-designs" data-sub="${esc(cur.id)}" title="${esc(tr('Manage in Helpers'))}">${esc(tr('Manage in Helpers'))}</button>`
    : '';
  const railAdd = canCustom
    ? `<button type="button" class="uit-rail-add" data-act="ui-tpl-add">${ic('plus', 14)}<span>${esc(tr('Add template'))}</span></button>`
    : '';
  b.innerHTML = `<div class="uit-modal" role="dialog" aria-modal="true" aria-label="${esc(tr('UI Design templates'))}">
    <header class="uit-head">
      <div class="uit-title">
        <span class="uit-cat">${ic('ui', 13)}<span>${esc(tr('UI Design'))}</span></span>
        <strong>${esc(cur.custom ? cur.label : tr(cur.label))}</strong>
        ${cur.custom ? `<span class="uit-item-badge">${esc(tr('Yours'))}</span>` : ''}
        ${cur.usage ? `<span class="uit-refs">${esc(cur.usage)}</span>` : ''}
        <span class="uit-count">${idx + 1} / ${list.length}</span>
      </div>
      <div class="uit-actions">
        <span class="uit-live-badge" title="${esc(tr('Interactive HTML preview — click and scroll inside'))}"><i aria-hidden="true"></i><span>${esc(tr('Live HTML'))}</span></span>
        <div class="uit-vp" role="group" aria-label="${esc(tr('Viewport width'))}">
          <button type="button" class="uit-vp-btn${vp === 'desktop' ? ' on' : ''}" data-act="ui-gal-vp" data-vp="desktop" aria-pressed="${vp === 'desktop'}">${esc(tr('Desktop'))}</button>
          <button type="button" class="uit-vp-btn${vp === 'tablet' ? ' on' : ''}" data-act="ui-gal-vp" data-vp="tablet" aria-pressed="${vp === 'tablet'}">${esc(tr('Tablet'))}</button>
          <button type="button" class="uit-vp-btn${vp === 'phone' ? ' on' : ''}" data-act="ui-gal-vp" data-vp="phone" aria-pressed="${vp === 'phone'}">${esc(tr('Phone'))}</button>
        </div>
        <button type="button" class="icon-btn" data-act="ui-gal-step" data-d="-1" title="${esc(tr('Previous template'))}" aria-label="${esc(tr('Previous template'))}">${ic('left', 16)}</button>
        <button type="button" class="icon-btn" data-act="ui-gal-step" data-d="1" title="${esc(tr('Next template'))}" aria-label="${esc(tr('Next template'))}">${ic('right', 16)}</button>
        ${customActions}
        ${manageAction}
        <button type="button" class="btn sm primary" data-act="ui-gal-use">${picked ? `${ic('check', 14)} ` : ''}${esc(tr(picked ? 'Selected' : (form ? 'Use template' : 'Use in new task')))}</button>
        <button type="button" class="icon-btn" data-act="lb-close" title="${esc(tr('Close'))}" aria-label="${esc(tr('Close'))}">${ic('x', 16)}</button>
      </div>
    </header>
    <div class="uit-body">
      <nav class="uit-rail" aria-label="${esc(tr('UI Design templates'))}">
        ${railAdd}
        ${list.map(k => `<button type="button" class="uit-item${k.id === cur.id ? ' on' : ''}" data-act="ui-gal-pick" data-sub="${k.id}" aria-current="${k.id === cur.id ? 'true' : 'false'}"><span class="uit-thumb">${uiTemplateArtHTML(k.id, { card:false })}</span><span class="uit-item-meta"><strong>${esc(k.custom ? k.label : tr(k.label))}${k.custom ? `<span class="uit-item-badge">${esc(tr('Yours'))}</span>` : ''}</strong>${k.usage ? `<small>${esc(k.usage)}</small>` : ''}<span class="uit-dots" aria-hidden="true">${(k.palettes || []).map(p => `<i style="background:${p.swatches[3]}"></i>`).join('')}</span></span></button>`).join('')}
      </nav>
      <div class="uit-main">
        ${pals.length ? `<div class="uit-palettes" role="radiogroup" aria-label="${esc(tr('Color palette'))}"><span class="uit-pal-lbl">${esc(tr('Color palette'))}</span>${pals.map(p => {
          const on = pal?.id === p.id;
          return `<button type="button" class="uit-pal-btn${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-act="ui-gal-color" data-color="${p.id}"><span class="uit-pal-sw" aria-hidden="true"><i style="background:${p.swatches[0]}"></i><i style="background:${p.swatches[1]}"></i><i style="background:${p.swatches[3]}"></i></span><span>${esc(p.label)}</span></button>`;
        }).join('')}</div>` : ''}
        <div class="uit-stage${vp === 'tablet' ? ' is-tablet' : vp === 'phone' ? ' is-phone' : ''}">
          <iframe class="uit-frame" src="${frameSrc}" sandbox="allow-scripts" title="${esc(cur.label)} live preview"${frameBg}></iframe>
        </div>
      </div>
    </div>
  </div>`;
  b.hidden = false;
  const rail = b.querySelector('.uit-rail');
  if (rail && railScroll) { rail.scrollTop = railScroll.top; rail.scrollLeft = railScroll.left; }
  b.querySelector('.uit-item.on')?.scrollIntoView?.({ block:'nearest', inline:'nearest' });
}
function openUiTemplateGallery(form, initialSub, from, initialColor = '') {
  const b = $('#lightbox');
  if (!b) return;
  if (customUiTemplatesHere() && (!CUSTOM_UI_TPLS.loaded || CUSTOM_UI_TPLS.error) && !CUSTOM_UI_TPLS.promise) {
    void loadCustomUiTemplates({ force:Boolean(CUSTOM_UI_TPLS.error) });
  }
  const list = UI_GALLERY_LIST();
  const c = form ? makeBox(form) : null;
  const fallback = c?.flags?.make?.kind === 'ui' && c.flags.make.sub !== 'auto' ? c.flags.make.sub : list[0]?.id || 'precision-saas';
  const sub = list.some(k => k.id === initialSub) ? initialSub : fallback;
  const color = initialColor || (c?.flags?.make?.kind === 'ui' && c.flags.make.sub === sub ? (c.flags.make.color || '') : (QS_CARD_COLOR[qsColorKey('ui', sub)] || ''));
  const defVp = makeKind('ui', sub)?.defaultVp || 'desktop';
  mkLb = null;
  slideGal = null;
  CUSTOM_UI_TPLS.editor = null;
  CUSTOM_SLIDE_TPLS.editor = null;
  uiGal = { formKey:form?.dataset?.comp || '', sub, color:uiPalette(sub, color)?.id || '', vp:defVp, vpPinned:false, from };
  renderUiGallery();
  b.addEventListener('penecho-lightbox-closed', () => {
    const back = uiGal?.from;
    uiGal = null;
    if (back?.isConnected) back.focus({ preventScroll:true });
  }, { once:true });
  b.querySelector('[data-act="ui-gal-use"]')?.focus({ preventScroll:true });
}
