// The page of designs: its list and one design in full.
// ---------- Helpers Pages: UI Designs & Slides (master-detail .sch-wrap) ----------
const TPL_HELPER = {
  ui:{ query:'', filter:'all', color:'', vp:'', vpPinned:false, mode:'preview', draft:null, loadingId:'', saving:false, error:'' },
  slides:{ query:'', filter:'all', color:'', slide:1, total:5, mode:'preview', draft:null, loadingId:'', saving:false, error:'' },
};
const uiDesignsHere = () => true;
const slidesHere = () => !(typeof HOSTED !== 'undefined' && HOSTED);
const tplViewName = kind => (kind === 'slides' ? 'slides' : 'ui-designs');
const templatesHelperPageUp = kind => S?.route?.view === tplViewName(kind) && !S.quickStart && !S.newPage && !S.shelfPage && !(typeof window !== 'undefined' && window.PenEchoCanvasShell?.active);
const tplGalleryList = kind => (kind === 'slides' ? SLIDE_GALLERY_LIST() : UI_GALLERY_LIST());
const tplHtmlUrl = (kind, id) => (kind === 'slides' ? SLIDE_HTML(id) : UI_TEMPLATE_HTML(id));
const tplApiBase = kind => (kind === 'slides' ? '/slide-templates' : '/ui-templates');

function templateHelperSnapshot(kind, sel) {
  if (sel) {
    return {
      label:sel.label || '',
      usage:sel.usage || '',
      summary:sel.summary || '',
      html:sel.html || '',
      defaultVp:sel.defaultVp === 'phone' ? 'phone' : 'desktop',
      hasThumb:Boolean(sel.hasThumb),
      thumbDataUrl:'',
      removeThumb:false,
      updatedAt:sel.updatedAt || 0,
    };
  }
  return { label:'', usage:'', summary:'', html:'', defaultVp:'desktop', hasThumb:false, thumbDataUrl:'', removeThumb:false, updatedAt:0 };
}
function templateHelperDirty(kind, sel, d) {
  if (!d) return false;
  if (!sel) {
    return Boolean(d.label.trim() || d.usage.trim() || d.summary.trim() || d.html.trim() || d.thumbDataUrl);
  }
  if (d.loading) return false;
  const base = d.base || templateHelperSnapshot(kind, sel);
  return d.label.trim() !== base.label.trim()
    || d.usage.trim() !== base.usage.trim()
    || d.summary.trim() !== base.summary.trim()
    || d.html !== base.html
    || (kind === 'ui' && d.defaultVp !== base.defaultVp)
    || Boolean(d.thumbDataUrl)
    || Boolean(d.removeThumb);
}
function templateHelperDraft(kind, sel) {
  const st = TPL_HELPER[kind];
  const id = sel ? sel.id : 'new';
  if (st.draft?.id === id) return st.draft;
  const snap = templateHelperSnapshot(kind, sel);
  st.draft = { id, ...snap, base:{ ...snap }, loading:Boolean(sel?.custom), loadError:'', error:'' };
  if (sel?.custom) void loadTemplateHelperDetail(kind, sel.id);
  return st.draft;
}
async function loadTemplateHelperDetail(kind, id) {
  const st = TPL_HELPER[kind];
  if (!id || !customTemplatesHere(kind) || typeof api !== 'function') return;
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const reqId = (st.loadSeq = (st.loadSeq || 0) + 1);
  st.loadingId = id;
  try {
    const res = await api(`${tplApiBase(kind)}/${encodeURIComponent(id)}`);
    if (st.loadSeq !== reqId || st.draft?.id !== id) return;
    if (!res?.template) throw new Error(tr('Could not load template.'));
    const t = res.template;
    const snap = {
      label:t.label || '',
      usage:t.usage || '',
      summary:t.summary || '',
      html:t.html || '',
      defaultVp:t.defaultVp === 'phone' ? 'phone' : 'desktop',
      hasThumb:Boolean(t.hasThumb),
      thumbDataUrl:'',
      removeThumb:false,
      updatedAt:t.updatedAt || 0,
    };
    const d = st.draft;
    const prevBase = d.base || {};
    st.draft = {
      id,
      label:d.label !== prevBase.label ? d.label : snap.label,
      usage:d.usage !== prevBase.usage ? d.usage : snap.usage,
      summary:d.summary !== prevBase.summary ? d.summary : snap.summary,
      html:snap.html,
      defaultVp:d.defaultVp !== prevBase.defaultVp ? d.defaultVp : snap.defaultVp,
      hasThumb:snap.hasThumb,
      thumbDataUrl:d.thumbDataUrl !== (prevBase.thumbDataUrl || '') ? d.thumbDataUrl : '',
      removeThumb:Boolean(d.removeThumb) !== Boolean(prevBase.removeThumb) ? Boolean(d.removeThumb) : false,
      updatedAt:snap.updatedAt,
      base:{ ...snap },
      loading:false,
      loadError:'',
      error:'',
    };
    templatesHelperRepaint(kind);
  } catch (err) {
    if (st.loadSeq === reqId && st.draft?.id === id) {
      st.draft.loading = false;
      st.draft.loadError = err?.message || tr('Could not load template.');
      st.draft.error = st.draft.loadError;
      templatesHelperRepaint(kind);
    }
  } finally {
    if (st.loadingId === id && st.loadSeq === reqId) st.loadingId = '';
  }
}
function templateHelperLeave(kind, then) {
  const st = TPL_HELPER[kind];
  const d = st?.draft;
  const sel = d && d.id !== 'new' ? customStoreFor(kind).list.find(t => t.id === d.id) || null : null;
  if (!d || !templateHelperDirty(kind, sel, d) || (d.id !== 'new' && !sel)) {
    if (st) st.draft = null;
    then();
    return;
  }
  if (typeof challengerConfirm === 'function') {
    challengerConfirm({
      title:'Leave without saving?',
      words:'What you changed here is not saved yet.',
      go:'Leave',
      danger:false,
      run:async () => { st.draft = null; then(); },
    });
  } else if (typeof confirm !== 'function' || confirm('Leave without saving?')) {
    st.draft = null;
    then();
  }
}
function templateHelperLeaveAny(then) {
  if (templatesHelperPageUp('ui')) { templateHelperLeave('ui', then); return; }
  if (templatesHelperPageUp('slides')) { templateHelperLeave('slides', then); return; }
  then();
}
function templatesHelperRepaint(kind) {
  if (!templatesHelperPageUp(kind) || typeof render !== 'function') return;
  const pane = $(`.tpl-wrap.is-${kind} .sch-list-pane`), top = pane?.scrollTop || 0;
  const active = document.activeElement?.id || '', caret = active && document.activeElement.selectionStart;
  render();
  const next = $(`.tpl-wrap.is-${kind} .sch-list-pane`);
  if (next) next.scrollTop = top;
  const field = active && /^tpl/.test(active) ? document.getElementById(active) : null;
  if (field) {
    field.focus({ preventScroll:true });
    if (typeof caret === 'number' && field.setSelectionRange) field.setSelectionRange(caret, caret);
  }
}
function refreshTemplatesHelperPage(kind) {
  const store = customStoreFor(kind);
  const st = TPL_HELPER[kind];
  if (!templatesHelperPageUp(kind) || !customTemplatesHere(kind) || store.promise || st.saving || Date.now() - store.at < 6000) return;
  if (st.draft && templateHelperDirty(kind, st.draft.id !== 'new' ? store.list.find(t => t.id === st.draft.id) : null, st.draft)) return;
  const before = store.sig;
  const loader = kind === 'slides' ? loadCustomSlideTemplates : loadCustomUiTemplates;
  void loader({ force:true }).then(() => { if (store.sig !== before) templatesHelperRepaint(kind); });
}
function useTemplateInNewTask(kind, sub, color = '') {
  if (typeof closeMenu === 'function') closeMenu();
  if (kind === 'slides' && typeof HOSTED !== 'undefined' && HOSTED) return;
  const pal = hasPalettes(kind) && sub !== 'auto' ? makePalette(kind, sub, color) : null;
  const make = { kind, sub, ...(pal ? { color:pal.id } : {}) };
  if (pal) QS_CARD_COLOR[qsColorKey(kind, sub)] = pal.id;
  if (typeof HOSTED !== 'undefined' && HOSTED) {
    const box = comp('newline');
    box.flags.make = make;
    if (typeof rememberBoxes === 'function') rememberBoxes();
    if (typeof go === 'function') go({ view:'newline' });
    return;
  }
  const qsKey = typeof QS_KEY === 'string' ? QS_KEY : 'quick-start';
  const box = comp(qsKey);
  box.flags.make = make;
  if (typeof rememberBoxes === 'function') rememberBoxes();
  if (S.quickStart) {
    const form = $('#qsRoot .composer');
    if (form && typeof syncComposer === 'function') syncComposer(form);
    if (typeof refreshQuickStart === 'function') refreshQuickStart();
    if (typeof qsFocusInput === 'function') qsFocusInput();
  } else if (typeof openQuickStart === 'function') {
    void openQuickStart();
  }
}
function templateHelperAskAI(kind, item) {
  if (typeof HOSTED !== 'undefined' && HOSTED) return;
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const isSlides = kind === 'slides';
  const words = item
    ? (isSlides
        ? tr('Change the PenEcho custom slide template "{name}" (id: {id}): ').replace('{name}', item.label).replace('{id}', item.id)
        : tr('Change the PenEcho custom UI template "{name}" (id: {id}): ').replace('{name}', item.label).replace('{id}', item.id))
    : (isSlides ? tr('Create a PenEcho custom slide template: ') : tr('Create a PenEcho custom UI template: '));
  const qsKey = typeof QS_KEY === 'string' ? QS_KEY : 'quick-start';
  const box = comp(qsKey);
  const had = String(box.text || '').trim();
  box.text = had && !had.startsWith(words.trim()) ? `${words}\n\n${had}` : had ? box.text : words;
  box.caret = { start:words.length, end:words.length, dir:'none', top:0 };
  if (typeof rememberBoxes === 'function') rememberBoxes();
  if (S.quickStart) {
    const input = $('#qsRoot .qs-input');
    if (input) {
      input.value = box.text;
      if (typeof syncComposer === 'function') syncComposer(input.closest('.composer'));
      input.focus({ preventScroll:true });
      input.setSelectionRange(words.length, words.length);
    }
  } else if (typeof openQuickStart === 'function') {
    void openQuickStart();
  }
}
function templateHelperRowHTML(kind, item, selectedId) {
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const on = item.id === selectedId;
  const label = item.custom ? item.label : tr(item.label);
  const sub = item.usage || '';
  const dots = (item.palettes || []).length
    ? `<span class="uit-dots tpl-row-dots" aria-hidden="true">${item.palettes.map(p => `<i style="background:${esc(p.swatches[3])}"></i>`).join('')}</span>`
    : '';
  return `<div class="sch-row-wrap" role="listitem"><button type="button" class="sch-row tpl-row${on ? ' on' : ''}" data-act="tpl-select" data-kind="${kind}" data-id="${esc(item.id)}" aria-current="${on ? 'true' : 'false'}" title="${esc(label)}"><span class="tpl-row-thumb">${templateArtHTML(kind, item.id, { card:false })}</span><span class="sch-row-main"><span class="tpl-row-head"><span class="sch-row-title">${esc(label)}</span>${item.custom ? `<span class="tpl-yours-badge">${esc(tr('Yours'))}</span>` : ''}</span>${sub ? `<span class="sch-row-sub">${esc(sub)}</span>` : ''}${dots}</span></button></div>`;
}
function templateHelperSyncSlidePage(detail, page) {
  const st = TPL_HELPER.slides;
  const total = Math.max(1, Number(st.total) || 5);
  st.slide = Math.max(1, Math.min(total, Number(page) || 1));
  detail.querySelectorAll('[data-act="tpl-slide-go"]').forEach(btn => {
    const on = Number(btn.dataset.slide) === st.slide;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
  });
  const cnt = detail.querySelector('.sg-page-count');
  if (cnt) cnt.textContent = `${st.slide} / ${total}`;
  detail.querySelector('[data-act="tpl-slide-go"].on')?.scrollIntoView?.({ block:'nearest', inline:'nearest' });
}
function templateHelperPreviewHTML(kind, cur) {
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const st = TPL_HELPER[kind];
  const isSlides = kind === 'slides';
  const pals = makePalettes(kind, cur.id);
  const savedColor = st.color && pals.some(p => p.id === st.color) ? st.color : (QS_CARD_COLOR[qsColorKey(kind, cur.id)] || '');
  const pal = makePalette(kind, cur.id, savedColor);
  st.color = pal?.id || '';
  if (pal) QS_CARD_COLOR[qsColorKey(kind, cur.id)] = pal.id;
  const frameBg = pal?.swatches?.[0] ? ` style="background:${esc(pal.swatches[0])}"` : '';
  let frameSrc = '';
  let vpControls = '';
  let slideFooter = '';
  let stageCls = 'tpl-stage';
  if (isSlides) {
    const slideNames = slideTemplatePages(cur);
    const total = slideNames.length;
    st.total = total;
    const slideNum = Math.max(1, Math.min(total, Number(st.slide) || 1));
    st.slide = slideNum;
    const parts = [`embed=1`, `slide=${slideNum}`];
    if (pal) parts.push(`palette=${encodeURIComponent(pal.id)}`);
    if (cur.custom && cur.updatedAt) parts.push(`v=${encodeURIComponent(String(cur.updatedAt))}`);
    frameSrc = `${SLIDE_HTML(cur.id)}?${parts.join('&')}`;
    stageCls += ' is-slide-stage';
    const badgeText = total === 5 ? tr('5 slides · 16:9') : `${total} ${total === 1 ? 'slide' : 'slides'} · 16:9`;
    vpControls = `<span class="uit-live-badge"><i aria-hidden="true"></i><span>${esc(badgeText)}</span></span>`;
    slideFooter = `<div class="sg-pages tpl-sg-pages" role="group" aria-label="${esc(tr('Deck pages'))}">
      <button type="button" class="sg-arrow" data-act="tpl-slide-page" data-d="-1" title="${esc(tr('Previous slide'))}" aria-label="${esc(tr('Previous slide'))}"${total <= 1 ? ' disabled' : ''}>${ic('left', 14)}</button>
      <div class="sg-pills">${slideNames.map((label, i) => {
        const n = i + 1, on = n === slideNum;
        return `<button type="button" class="sg-pill${on ? ' on' : ''}" data-act="tpl-slide-go" data-slide="${n}" aria-pressed="${on}"><b>${n}</b><span>${esc(label)}</span></button>`;
      }).join('')}</div>
      <span class="sg-page-count">${slideNum} / ${total}</span>
      <button type="button" class="sg-arrow" data-act="tpl-slide-page" data-d="1" title="${esc(tr('Next slide'))}" aria-label="${esc(tr('Next slide'))}"${total <= 1 ? ' disabled' : ''}>${ic('right', 14)}</button>
    </div>`;
  } else {
    const vp = st.vpPinned && st.vp ? st.vp : (cur.defaultVp || 'desktop');
    st.vp = vp;
    const parts = [];
    if (pal) parts.push(`palette=${encodeURIComponent(pal.id)}`);
    if (cur.custom && cur.updatedAt) parts.push(`v=${encodeURIComponent(String(cur.updatedAt))}`);
    frameSrc = `${UI_TEMPLATE_HTML(cur.id)}${parts.length ? `?${parts.join('&')}` : ''}`;
    if (vp === 'tablet') stageCls += ' is-tablet';
    else if (vp === 'phone') stageCls += ' is-phone';
    vpControls = `<div class="uit-vp" role="group" aria-label="${esc(tr('Viewport width'))}">
      <button type="button" class="uit-vp-btn${vp === 'desktop' ? ' on' : ''}" data-act="tpl-vp" data-vp="desktop" aria-pressed="${vp === 'desktop'}">${esc(tr('Desktop'))}</button>
      <button type="button" class="uit-vp-btn${vp === 'tablet' ? ' on' : ''}" data-act="tpl-vp" data-vp="tablet" aria-pressed="${vp === 'tablet'}">${esc(tr('Tablet'))}</button>
      <button type="button" class="uit-vp-btn${vp === 'phone' ? ' on' : ''}" data-act="tpl-vp" data-vp="phone" aria-pressed="${vp === 'phone'}">${esc(tr('Phone'))}</button>
    </div>`;
  }
  const paletteRow = pals.length
    ? `<div class="uit-palettes tpl-palettes" role="radiogroup" aria-label="${esc(tr('Color palette'))}"><span class="uit-pal-lbl">${esc(tr('Color palette'))}</span>${pals.map(p => {
        const on = pal?.id === p.id;
        return `<button type="button" class="uit-pal-btn${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-act="tpl-color" data-kind="${kind}" data-id="${esc(cur.id)}" data-color="${esc(p.id)}" title="${esc(p.label)}"><span class="uit-pal-sw" aria-hidden="true"><i style="background:${esc(p.swatches[0])}"></i><i style="background:${esc(p.swatches[1])}"></i><i style="background:${esc(p.swatches[3])}"></i></span><span>${esc(p.label)}</span></button>`;
      }).join('')}</div>`
    : '';
  return `<section class="sch-card tpl-preview-card">
    <div class="tpl-preview-toolbar">
      ${paletteRow || `<span class="tpl-preview-hint">${esc(tr('Interactive HTML preview — click and scroll inside'))}</span>`}
      <div class="tpl-preview-right">${vpControls}</div>
    </div>
    <div class="${stageCls}">
      <iframe class="uit-frame tpl-frame" src="${frameSrc}" sandbox="allow-scripts" title="${esc(cur.label)} live preview"${frameBg}></iframe>
    </div>
    ${slideFooter}
  </section>`;
}
function templateHelperEditorHTML(kind, sel, d) {
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const isSlides = kind === 'slides';
  const isEdit = Boolean(sel?.custom);
  const apiBase = tplApiBase(kind);
  const thumbSrc = d.thumbDataUrl || (isEdit && d.hasThumb && !d.removeThumb ? `${customUiApiUrl(`${apiBase}/${encodeURIComponent(sel.id)}/thumb`)}${d.updatedAt ? `?v=${d.updatedAt}` : ''}` : '');
  const detectedPals = parseHtmlPalettesClient(d.html || '');
  const palPreviewHTML = detectedPals.length
    ? `<span class="uit-pal-detected-lbl">${esc(tr('Detected palettes'))}:</span>${detectedPals.map(p => `<span class="uit-pal-chip"><span class="cmp-swatch" aria-hidden="true"><i style="background:${esc(p.swatches[0])}"></i><i style="background:${esc(p.swatches[3])}"></i></span><span>${esc(p.label)}</span></span>`).join('')}`
    : `<span class="uit-pal-none">${esc(tr('No html[data-palette="…"] blocks detected — template uses its own colors.'))}</span>`;
  const detectedSlides = isSlides ? parseHtmlSlidesClient(d.html || '') : [];
  const slidesPreviewHTML = isSlides
    ? (detectedSlides.length
        ? `<span class="uit-pal-detected-lbl">${esc(tr('Detected slides'))} (${detectedSlides.length}):</span>${detectedSlides.slice(0, 8).map((title, i) => `<span class="uit-pal-chip"><b>${i + 1}</b><span>${esc(title)}</span></span>`).join('')}${detectedSlides.length > 8 ? `<span class="uit-pal-none">+${detectedSlides.length - 8}</span>` : ''}`
        : `<span class="uit-pal-none">${esc(tr('No .slide elements detected yet — rendered as a single slide.'))}</span>`)
    : '';
  const errMsg = d.loadError || d.error || '';
  const errRetry = d.loadError && sel
    ? `<button type="button" class="btn sm" data-act="tpl-draft-retry" data-kind="${kind}" data-id="${esc(sel.id)}">${esc(tr('Try again'))}</button>`
    : '';
  return `<section class="sch-card tpl-editor-card">
    <div class="tpl-editor-body">
      <div class="uit-editor-err${errRetry ? ' tpl-err-banner' : ''}" id="tplError" role="alert"${errMsg ? '' : ' hidden'}><span>${esc(errMsg)}</span>${errRetry}</div>
      <div class="uit-drop tpl-drop" data-drop="tpl-html" data-kind="${kind}">
        <div class="uit-drop-copy">
          <strong>${esc(tr('Reference HTML file'))}</strong>
          <small>${esc(tr('Drop an .html file here, upload one, or paste self-contained HTML below. Saved to your PenEcho instance for all projects.'))}</small>
        </div>
        <label class="btn sm uit-file-btn">
          ${ic('file', 14)}<span>${esc(tr('Upload .html file'))}</span>
          <input type="file" accept=".html,.htm,text/html" class="tpl-html-file" data-kind="${kind}" hidden>
        </label>
      </div>
      <div class="uit-field-row">
        <label class="uit-field">
          <span>${esc(tr('Template name'))} <em>*</em></span>
          <input type="text" id="tplLabel" name="label" required maxlength="60" value="${esc(d.label || '')}" placeholder="${esc(tr(isSlides ? 'e.g. Board Quarterly Deck' : 'e.g. My Brand Design'))}" autocomplete="off">
        </label>
        <label class="uit-field">
          <span>${esc(tr('Best for'))}</span>
          <input type="text" id="tplUsage" name="usage" maxlength="140" value="${esc(d.usage || '')}" placeholder="${esc(tr(isSlides ? 'e.g. Board Decks · Product Reviews · Strategy' : 'e.g. Internal Tools · Dashboards · Docs'))}" autocomplete="off">
        </label>
      </div>
      <label class="uit-field">
        <span>${esc(tr('Style notes for AI'))}</span>
        <textarea id="tplSummary" name="summary" rows="2" maxlength="600" placeholder="${esc(tr('Optional visual rules: typography, spacing, surfaces, or things to avoid.'))}">${esc(d.summary || '')}</textarea>
      </label>
      <label class="uit-field">
        <span>${esc(tr('Reference HTML'))} <em>*</em></span>
        <textarea id="tplHtml" name="html" class="uit-html-input" rows="10" required spellcheck="false"${d.loading || d.loadError ? ' disabled' : ''} placeholder="${esc(d.loading ? tr('Loading…') : '<!doctype html>\n<html lang="en">...')}">${esc(d.html || '')}</textarea>
      </label>
      <div class="uit-pal-preview" id="tplPalPreview">${palPreviewHTML}</div>
      ${isSlides ? `<div class="uit-pal-preview uit-slides-preview" id="tplSlidesPreview">${slidesPreviewHTML}</div>` : ''}
      <div class="uit-extra-row">
        <div class="uit-thumb-ctl">
          <span class="uit-field-lbl">${esc(tr('Thumbnail image'))} <small>(${esc(tr('optional'))})</small></span>
          <div class="uit-thumb-bar">
            ${thumbSrc ? `<img class="uit-thumb-mini" src="${esc(thumbSrc)}" alt="">` : ''}
            <label class="btn sm uit-file-btn">
              ${ic('image', 14)}<span>${esc(tr(thumbSrc ? 'Replace image' : 'Upload image'))}</span>
              <input type="file" accept="image/png,image/jpeg,image/webp" class="tpl-thumb-file" data-kind="${kind}" hidden>
            </label>
            ${thumbSrc ? `<button type="button" class="btn sm" data-act="tpl-clear-thumb" data-kind="${kind}">${esc(tr('Remove'))}</button>` : ''}
          </div>
        </div>
        ${!isSlides ? `<div class="uit-vp-ctl">
          <span class="uit-field-lbl">${esc(tr('Default preview'))}</span>
          <div class="uit-vp" role="radiogroup" aria-label="${esc(tr('Default preview'))}">
            <button type="button" class="uit-vp-btn${d.defaultVp !== 'phone' ? ' on' : ''}" data-act="tpl-def-vp" data-kind="${kind}" data-vp="desktop" aria-pressed="${d.defaultVp !== 'phone'}">${esc(tr('Desktop'))}</button>
            <button type="button" class="uit-vp-btn${d.defaultVp === 'phone' ? ' on' : ''}" data-act="tpl-def-vp" data-kind="${kind}" data-vp="phone" aria-pressed="${d.defaultVp === 'phone'}">${esc(tr('Phone'))}</button>
          </div>
        </div>` : ''}
      </div>
    </div>
  </section>`;
}
function templateHelperDetailHTML(kind, sel, making) {
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const st = TPL_HELPER[kind];
  const isSlides = kind === 'slides';
  const canCustom = customTemplatesHere(kind);
  const hosted = typeof HOSTED !== 'undefined' && HOSTED;

  if (making) {
    const d = templateHelperDraft(kind, null);
    const title = d.label.trim() || tr(isSlides ? 'New slide template' : 'New UI template');
    return `<form class="sch-detail-inner tpl-detail-inner" id="tplForm" data-kind="${kind}" data-id="new" novalidate>
      <div class="sch-head tpl-head">
        <div class="sch-title-area">
          <div class="tpl-title-row"><h1 class="sch-title${d.label.trim() ? '' : ' is-auto'}">${esc(title)}</h1><span class="tpl-yours-badge">${esc(tr('Yours'))}</span></div>
          <p class="sch-title-hint">${esc(tr('Saved to your PenEcho instance and available across all projects.'))}</p>
        </div>
        <div class="sch-acts">
          <button type="submit" class="btn primary" id="tplSave"${st.saving ? ' disabled' : ''}>${esc(tr(st.saving ? 'Saving…' : 'Create'))}</button>
          ${!hosted ? `<button type="button" class="btn" data-act="tpl-ask" data-kind="${kind}">${ic('spark', 14)}<span>${esc(tr('Ask AI'))}</span></button>` : ''}
        </div>
      </div>
      ${templateHelperEditorHTML(kind, null, d)}
    </form>`;
  }

  if (!sel) {
    return `<div class="sch-empty"><span class="sch-empty-ic">${ic(isSlides ? 'slides' : 'ui', 20)}</span><h1>${esc(tr(isSlides ? 'Slides' : 'UI Designs'))}</h1><p>${esc(tr('Select a template from the list to preview or customize it.'))}</p></div>`;
  }

  const label = sel.custom ? sel.label : tr(sel.label);
  const fullBtn = `<button type="button" class="btn" data-act="tpl-fullscreen" data-kind="${kind}" data-id="${esc(sel.id)}" title="${esc(tr('Full-screen preview'))}">${ic('expand', 14)}<span>${esc(tr('Full-screen'))}</span></button>`;

  if (!sel.custom) {
    return `<div class="sch-detail-inner tpl-detail-inner">
      <div class="sch-head tpl-head">
        <div class="sch-title-area">
          <div class="tpl-title-row"><h1 class="sch-title">${esc(label)}</h1><span class="tpl-builtin-badge">${esc(tr('Built-in'))}</span></div>
          ${sel.usage ? `<p class="sch-title-hint">${esc(sel.usage)}</p>` : ''}
        </div>
        <div class="sch-acts">
          <button type="button" class="btn primary" data-act="tpl-use-task" data-kind="${kind}" data-id="${esc(sel.id)}">${ic('plus', 14)}<span>${esc(tr('Use in new task'))}</span></button>
          ${canCustom ? `<button type="button" class="btn" data-act="tpl-customize" data-kind="${kind}" data-id="${esc(sel.id)}">${ic('copy', 14)}<span>${esc(tr('Customize copy'))}</span></button>` : ''}
          ${fullBtn}
        </div>
      </div>
      ${templateHelperPreviewHTML(kind, sel)}
    </div>`;
  }

  const mode = st.mode === 'edit' && canCustom ? 'edit' : 'preview';
  const modeTabs = canCustom
    ? `<div class="seg tpl-mode-tabs" role="tablist" aria-label="${esc(tr('Template view'))}">
        <button type="button" role="tab" aria-selected="${mode === 'preview'}" class="${mode === 'preview' ? 'on' : ''}" data-act="tpl-mode" data-kind="${kind}" data-mode="preview">${esc(tr('Preview'))}</button>
        <button type="button" role="tab" aria-selected="${mode === 'edit'}" class="${mode === 'edit' ? 'on' : ''}" data-act="tpl-mode" data-kind="${kind}" data-mode="edit">${esc(tr('Edit'))}</button>
      </div>`
    : '';

  if (mode === 'edit') {
    const d = templateHelperDraft(kind, sel);
    const dirty = templateHelperDirty(kind, sel, d);
    return `<form class="sch-detail-inner tpl-detail-inner" id="tplForm" data-kind="${kind}" data-id="${esc(sel.id)}" novalidate>
      <div class="sch-head tpl-head">
        <div class="sch-title-area">
          <div class="tpl-title-row"><h1 class="sch-title">${esc(sel.label)}</h1><span class="tpl-yours-badge">${esc(tr('Yours'))}</span>${modeTabs}</div>
          ${sel.usage ? `<p class="sch-title-hint">${esc(sel.usage)}</p>` : ''}
        </div>
        <div class="sch-acts">
          <button type="submit" class="btn primary" id="tplSave"${st.saving || d.loading || d.loadError || !dirty ? ' disabled' : ''}>${esc(tr(st.saving ? 'Saving…' : 'Save'))}</button>
          <button type="button" class="btn" data-act="tpl-use-task" data-kind="${kind}" data-id="${esc(sel.id)}"><span>${esc(tr('Use in new task'))}</span></button>
          ${!hosted ? `<button type="button" class="btn" data-act="tpl-ask" data-kind="${kind}" data-id="${esc(sel.id)}">${ic('spark', 14)}<span>${esc(tr('Ask AI'))}</span></button>` : ''}
          <button type="button" class="btn sch-danger-text" data-act="tpl-delete" data-kind="${kind}" data-id="${esc(sel.id)}">${esc(tr('Delete'))}</button>
        </div>
      </div>
      ${templateHelperEditorHTML(kind, sel, d)}
    </form>`;
  }

  return `<div class="sch-detail-inner tpl-detail-inner">
    <div class="sch-head tpl-head">
      <div class="sch-title-area">
        <div class="tpl-title-row"><h1 class="sch-title">${esc(sel.label)}</h1><span class="tpl-yours-badge">${esc(tr('Yours'))}</span>${modeTabs}</div>
        ${sel.usage ? `<p class="sch-title-hint">${esc(sel.usage)}</p>` : ''}
      </div>
      <div class="sch-acts">
        <button type="button" class="btn primary" data-act="tpl-use-task" data-kind="${kind}" data-id="${esc(sel.id)}">${ic('plus', 14)}<span>${esc(tr('Use in new task'))}</span></button>
        ${!hosted ? `<button type="button" class="btn" data-act="tpl-ask" data-kind="${kind}" data-id="${esc(sel.id)}">${ic('spark', 14)}<span>${esc(tr('Ask AI'))}</span></button>` : ''}
        ${fullBtn}
        ${canCustom ? `<button type="button" class="btn sch-danger-text" data-act="tpl-delete" data-kind="${kind}" data-id="${esc(sel.id)}">${esc(tr('Delete'))}</button>` : ''}
      </div>
    </div>
    ${templateHelperPreviewHTML(kind, sel)}
  </div>`;
}
function templateHelperFilterData(kind) {
  const hosted = typeof HOSTED !== 'undefined' && HOSTED;
  const st = TPL_HELPER[kind];
  const all = tplGalleryList(kind);
  const q = st.query.trim().toLowerCase();
  const filter = hosted && st.filter === 'yours' ? 'all' : st.filter;
  const filtered = all.filter(item => {
    if (filter === 'yours' && !item.custom) return false;
    if (filter === 'builtin' && item.custom) return false;
    if (!q) return true;
    const hay = `${item.label || ''} ${item.usage || ''} ${item.summary || ''} ${item.id || ''}`.toLowerCase();
    return hay.includes(q);
  });
  return { all, filter, filtered };
}
function templateHelperListInnerHTML(kind, { filtered, filter, selId, making }) {
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const isSlides = kind === 'slides';
  const yours = filtered.filter(t => t.custom);
  const builtins = filtered.filter(t => !t.custom);
  const newRow = making
    ? `<div class="sch-row-wrap" role="listitem"><button type="button" class="sch-row on" aria-current="true"><span class="sch-row-main"><span class="sch-row-title is-auto">${esc(tr(isSlides ? 'New slide template' : 'New UI template'))}</span></span></button></div>`
    : '';
  let listHTML = '';
  if (yours.length) {
    listHTML += `<div class="chl-stage-group"><div class="chl-stage-head"><span>${esc(tr('Your templates'))}</span><em>${yours.length}</em></div>${yours.map(t => templateHelperRowHTML(kind, t, selId)).join('')}</div>`;
  }
  if (builtins.length) {
    listHTML += `<div class="chl-stage-group"><div class="chl-stage-head"><span>${esc(tr('Built-in templates'))}</span><em>${builtins.length}</em></div>${builtins.map(t => templateHelperRowHTML(kind, t, selId)).join('')}</div>`;
  }
  if (!yours.length && !builtins.length && !making) {
    listHTML = `<p class="chl-empty-filter">${esc(tr(filter === 'yours' ? 'No custom templates yet.' : 'No templates match this filter.'))}</p>`;
  }
  return `${newRow}${listHTML}`;
}
