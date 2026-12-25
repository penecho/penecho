// Adding and changing a template of one's own.
// ---------- Add / Edit Custom UI & Slide Template Modal (#lightbox, below top bar) ----------
function parseHtmlPalettesClient(html) {
  const src = String(html || '');
  const out = [];
  const seen = new Set();
  const norm = raw => {
    const s = String(raw || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toUpperCase();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toUpperCase();
    return '';
  };
  const blockRe = /html\[data-palette\s*=\s*["']([a-z0-9-]+)["']\]\s*\{([^}]*)\}/gi;
  let m;
  while ((m = blockRe.exec(src)) !== null) {
    const id = m[1].toLowerCase();
    if (seen.has(id)) continue;
    const body = m[2] || '';
    const pick = names => {
      for (const n of names) {
        const vm = body.match(new RegExp(`--${n}\\s*:\\s*(#[0-9a-fA-F]{3,6})\\b`, 'i'));
        if (vm && norm(vm[1])) return norm(vm[1]);
      }
      return '';
    };
    seen.add(id);
    const bg = pick(['bg', 'canvas', 'page', 'paper', 'bg-canvas', 'background']) || '#F8FAFC';
    const surface = pick(['surface', 's1', 'card', 'panel', 'raised', 'bg-surface', 'bg-card']) || bg;
    const ink = pick(['ink', 'text', 'fg', 'ink-1', 'text-primary']) || '#0F172A';
    const accent = pick(['accent', 'ac', 'primary', 'brand', 'link', 'accent-1']) || '#2563EB';
    const label = id.split('-').filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
    out.push({ id, label, swatches:[bg, surface, ink, accent] });
    if (out.length >= 6) break;
  }
  return out;
}
function parseHtmlSlidesClient(html) {
  const src = String(html || '');
  const tagRe = /<(?:section|div|article)\b([^>]*\bclass\s*=\s*["'][^"']*\bslide\b[^"']*["'][^>]*)>/gi;
  const hits = [];
  let m;
  while ((m = tagRe.exec(src)) !== null) {
    hits.push({ attrs:m[1] || '', start:m.index, end:tagRe.lastIndex });
    if (hits.length >= 20) break;
  }
  if (!hits.length) return [];
  return hits.map((hit, i) => {
    const attrTitle = hit.attrs.match(/\bdata-slide-title\s*=\s*["']([^"']+)["']/i)?.[1];
    const clean = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 56);
    if (attrTitle && clean(attrTitle)) return clean(attrTitle);
    const nextStart = hits[i + 1] ? hits[i + 1].start : Math.min(src.length, hit.end + 4000);
    const slice = src.slice(hit.end, nextStart);
    const heading = slice.match(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/i)?.[1];
    return (heading && clean(heading)) || `Slide ${i + 1}`;
  });
}
function extractHtmlTitleClient(html) {
  const m = String(html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) : '';
}
function activeModalTemplateEditor() {
  return CUSTOM_UI_TPLS.editor || CUSTOM_SLIDE_TPLS.editor || null;
}
function templateEditorSyncPreviewMeta(root, kind = 'ui') {
  if (!root) return;
  const html = root.querySelector('[name="html"]')?.value || '';
  const detected = parseHtmlPalettesClient(html);
  const host = root.querySelector('.uit-pal-preview');
  const tr = typeof linesT === 'function' ? linesT : v => v;
  if (host) {
    if (!detected.length) {
      host.innerHTML = `<span class="uit-pal-none">${esc(tr('No html[data-palette="…"] blocks detected — template uses its own colors.'))}</span>`;
    } else {
      host.innerHTML = `<span class="uit-pal-detected-lbl">${esc(tr('Detected palettes'))}:</span>${detected.map(p => `<span class="uit-pal-chip"><span class="cmp-swatch" aria-hidden="true"><i style="background:${esc(p.swatches[0])}"></i><i style="background:${esc(p.swatches[3])}"></i></span><span>${esc(p.label)}</span></span>`).join('')}`;
    }
  }
  if (kind === 'slides') {
    const slideHost = root.querySelector('.uit-slides-preview');
    if (slideHost) {
      const slides = parseHtmlSlidesClient(html);
      if (!slides.length) {
        slideHost.innerHTML = `<span class="uit-pal-none">${esc(tr('No .slide elements detected yet — rendered as a single slide.'))}</span>`;
      } else {
        slideHost.innerHTML = `<span class="uit-pal-detected-lbl">${esc(tr('Detected slides'))} (${slides.length}):</span>${slides.slice(0, 8).map((title, i) => `<span class="uit-pal-chip"><b>${i + 1}</b><span>${esc(title)}</span></span>`).join('')}${slides.length > 8 ? `<span class="uit-pal-none">+${slides.length - 8}</span>` : ''}`;
      }
    }
  }
}
function uiTemplateEditorSyncPalettes(modal) {
  const ed = activeModalTemplateEditor();
  if (!modal || !ed) return;
  templateEditorSyncPreviewMeta(modal, ed.kind || 'ui');
}
function renderUiTemplateEditor() {
  const b = $('#lightbox');
  const ed = activeModalTemplateEditor();
  if (!b || !ed) return;
  const kind = ed.kind === 'slides' ? 'slides' : 'ui';
  const isSlides = kind === 'slides';
  const apiBase = isSlides ? '/slide-templates' : '/ui-templates';
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const isEdit = Boolean(ed.id);
  const thumbSrc = ed.thumbDataUrl || (isEdit && ed.hasThumb && !ed.removeThumb ? `${customUiApiUrl(`${apiBase}/${encodeURIComponent(ed.id)}/thumb`)}${ed.updatedAt ? `?v=${ed.updatedAt}` : ''}` : '');
  const titleText = isSlides
    ? (isEdit ? 'Edit slide template' : 'Add slide template')
    : (isEdit ? 'Edit UI template' : 'Add UI template');
  const deleteAct = isSlides ? 'slide-tpl-delete' : 'ui-tpl-delete';
  const errMsg = ed.loadError || ed.error || '';
  const errRetry = ed.loadError && isEdit
    ? `<button type="button" class="btn sm" data-act="ui-tpl-draft-retry" data-kind="${kind}" data-id="${esc(ed.id)}">${esc(tr('Try again'))}</button>`
    : '';
  b.innerHTML = `<div class="uit-modal uit-editor${isSlides ? ' is-slides' : ''}" role="dialog" aria-modal="true" aria-labelledby="uitEdTitle">
    <header class="uit-head">
      <div class="uit-title">
        <span class="uit-cat">${ic(isSlides ? 'slides' : 'ui', 13)}<span>${esc(tr(isSlides ? 'Slides' : 'UI Design'))}</span></span>
        <h2 class="uit-heading" id="uitEdTitle">${esc(tr(titleText))}</h2>
      </div>
      <div class="uit-actions">
        <button type="button" class="icon-btn" data-act="lb-close" title="${esc(tr('Close'))}" aria-label="${esc(tr('Close'))}">${ic('x', 16)}</button>
      </div>
    </header>
    <form class="uit-editor-form" data-kind="${kind}" novalidate>
      <div class="uit-editor-body">
        <div class="uit-editor-err${errRetry ? ' tpl-err-banner' : ''}" role="alert"${errMsg ? '' : ' hidden'}><span>${esc(errMsg)}</span>${errRetry}</div>
        <div class="uit-drop" data-drop="html">
          <div class="uit-drop-copy">
            <strong>${esc(tr('Reference HTML file'))}</strong>
            <small>${esc(tr('Drop an .html file here, upload one, or paste self-contained HTML below. Saved to your PenEcho instance for all projects.'))}</small>
          </div>
          <label class="btn sm uit-file-btn">
            ${ic('file', 14)}<span>${esc(tr('Upload .html file'))}</span>
            <input type="file" accept=".html,.htm,text/html" class="uit-html-file" hidden>
          </label>
        </div>
        <div class="uit-field-row">
          <label class="uit-field">
            <span>${esc(tr('Template name'))} <em>*</em></span>
            <input type="text" name="label" required maxlength="60" value="${esc(ed.label || '')}" placeholder="${esc(tr(isSlides ? 'e.g. Board Quarterly Deck' : 'e.g. My Brand Design'))}" autocomplete="off">
          </label>
          <label class="uit-field">
            <span>${esc(tr('Best for'))}</span>
            <input type="text" name="usage" maxlength="140" value="${esc(ed.usage || '')}" placeholder="${esc(tr(isSlides ? 'e.g. Board Decks · Product Reviews · Strategy' : 'e.g. Internal Tools · Dashboards · Docs'))}" autocomplete="off">
          </label>
        </div>
        <label class="uit-field">
          <span>${esc(tr('Style notes for AI'))}</span>
          <textarea name="summary" rows="2" maxlength="600" placeholder="${esc(tr('Optional visual rules: typography, spacing, surfaces, or things to avoid.'))}">${esc(ed.summary || '')}</textarea>
        </label>
        <label class="uit-field">
          <span>${esc(tr('Reference HTML'))} <em>*</em></span>
          <textarea name="html" class="uit-html-input" rows="8" required spellcheck="false"${ed.loading || ed.loadError ? ' disabled' : ''} placeholder="${esc(ed.loading ? tr('Loading…') : '<!doctype html>\n<html lang="en">...')}"></textarea>
        </label>
        <div class="uit-pal-preview"></div>
        ${isSlides ? '<div class="uit-pal-preview uit-slides-preview"></div>' : ''}
        <div class="uit-extra-row">
          <div class="uit-thumb-ctl">
            <span class="uit-field-lbl">${esc(tr('Thumbnail image'))} <small>(${esc(tr('optional'))})</small></span>
            <div class="uit-thumb-bar">
              ${thumbSrc ? `<img class="uit-thumb-mini" src="${esc(thumbSrc)}" alt="">` : ''}
              <label class="btn sm uit-file-btn">
                ${ic('image', 14)}<span>${esc(tr(thumbSrc ? 'Replace image' : 'Upload image'))}</span>
                <input type="file" accept="image/png,image/jpeg,image/webp" class="uit-thumb-file" hidden>
              </label>
              ${thumbSrc ? `<button type="button" class="btn sm" data-act="ui-tpl-clear-thumb">${esc(tr('Remove'))}</button>` : ''}
            </div>
          </div>
          ${!isSlides ? `<div class="uit-vp-ctl">
            <span class="uit-field-lbl">${esc(tr('Default preview'))}</span>
            <div class="uit-vp" role="radiogroup" aria-label="${esc(tr('Default preview'))}">
              <button type="button" class="uit-vp-btn${ed.defaultVp !== 'phone' ? ' on' : ''}" data-act="ui-tpl-vp" data-vp="desktop" aria-pressed="${ed.defaultVp !== 'phone'}">${esc(tr('Desktop'))}</button>
              <button type="button" class="uit-vp-btn${ed.defaultVp === 'phone' ? ' on' : ''}" data-act="ui-tpl-vp" data-vp="phone" aria-pressed="${ed.defaultVp === 'phone'}">${esc(tr('Phone'))}</button>
            </div>
          </div>` : ''}
        </div>
      </div>
      <footer class="uit-editor-foot">
        ${isEdit ? `<button type="button" class="btn sm danger" data-act="${deleteAct}" data-sub="${esc(ed.id)}">${ic('trash', 13)}<span>${esc(tr('Delete'))}</span></button>` : '<span></span>'}
        <div class="uit-editor-foot-r">
          <button type="button" class="btn sm" data-act="lb-close">${esc(tr('Cancel'))}</button>
          <button type="submit" class="btn sm primary"${ed.saving || ed.loading || ed.loadError ? ' disabled' : ''}>${esc(tr(ed.saving ? 'Saving…' : ed.loading ? 'Loading…' : isEdit ? 'Update template' : 'Save template'))}</button>
        </div>
      </footer>
    </form>
  </div>`;
  b.hidden = false;
  const modal = b.querySelector('.uit-editor');
  const formEl = modal?.querySelector('.uit-editor-form');
  if (!formEl) return;
  const htmlArea = formEl.querySelector('[name="html"]');
  if (htmlArea) htmlArea.value = ed.html || '';
  uiTemplateEditorSyncPalettes(modal);

  const readHtmlFile = file => {
    if (!file || ed.loading || ed.loadError) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      const htmlEl = formEl.querySelector('[name="html"]');
      if (htmlEl) htmlEl.value = text;
      ed.html = text;
      const labelEl = formEl.querySelector('[name="label"]');
      if (labelEl && !labelEl.value.trim()) {
        const guessed = extractHtmlTitleClient(text) || file.name.replace(/\.(?:html?|htm)$/i, '').replace(/[-_]+/g, ' ').trim();
        if (guessed) { labelEl.value = guessed.slice(0, 60); ed.label = labelEl.value; }
      }
      uiTemplateEditorSyncPalettes(modal);
    };
    reader.readAsText(file);
  };

  formEl.querySelector('.uit-html-file')?.addEventListener('change', e => readHtmlFile(e.target.files?.[0]));
  const dropZone = formEl.querySelector('.uit-drop');
  if (dropZone) {
    dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('is-over'); });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('is-over'));
    dropZone.addEventListener('drop', e => {
      e.preventDefault();
      dropZone.classList.remove('is-over');
      const file = e.dataTransfer?.files?.[0];
      if (file) readHtmlFile(file);
    });
  }
  formEl.querySelector('[name="html"]')?.addEventListener('input', e => {
    ed.html = e.target.value;
    uiTemplateEditorSyncPalettes(modal);
  });
  formEl.querySelector('[name="label"]')?.addEventListener('input', e => { ed.label = e.target.value; });
  formEl.querySelector('[name="usage"]')?.addEventListener('input', e => { ed.usage = e.target.value; });
  formEl.querySelector('[name="summary"]')?.addEventListener('input', e => { ed.summary = e.target.value; });
  formEl.querySelector('.uit-thumb-file')?.addEventListener('change', e => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      ed.thumbDataUrl = String(reader.result || '');
      ed.removeThumb = false;
      renderUiTemplateEditor();
    };
    reader.readAsDataURL(file);
  });
  formEl.addEventListener('submit', e => { e.preventDefault(); void submitUiTemplateForm(formEl); });
}
async function submitUiTemplateForm(formEl) {
  const ed = activeModalTemplateEditor();
  if (!ed || ed.saving || ed.loading || ed.loadError || !formEl) return;
  const kind = ed.kind === 'slides' ? 'slides' : 'ui';
  const isSlides = kind === 'slides';
  const store = customStoreFor(kind);
  const apiBase = isSlides ? '/slide-templates' : '/ui-templates';
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const label = (formEl.querySelector('[name="label"]')?.value || '').trim();
  const usage = (formEl.querySelector('[name="usage"]')?.value || '').trim();
  const summary = (formEl.querySelector('[name="summary"]')?.value || '').trim();
  const html = formEl.querySelector('[name="html"]')?.value || '';
  ed.label = label; ed.usage = usage; ed.summary = summary; ed.html = html;
  if (!label) { ed.error = tr('Give this template a name.'); renderUiTemplateEditor(); $('#lightbox .uit-editor-form [name="label"]')?.focus?.(); return; }
  if (!html.trim()) { ed.error = tr('Upload or paste the template HTML.'); renderUiTemplateEditor(); $('#lightbox .uit-editor-form [name="html"]')?.focus?.(); return; }
  ed.saving = true;
  ed.error = '';
  renderUiTemplateEditor();
  try {
    const isEdit = Boolean(ed.id);
    const payload = {
      label,
      usage,
      summary,
      html,
      ...(!isSlides ? { defaultVp:ed.defaultVp === 'phone' ? 'phone' : 'desktop' } : {}),
      ...(ed.thumbDataUrl ? { thumbDataUrl:ed.thumbDataUrl } : {}),
      ...(isEdit && ed.removeThumb ? { removeThumb:true } : {}),
    };
    const res = await api(isEdit ? `${apiBase}/${encodeURIComponent(ed.id)}` : apiBase, {
      method:isEdit ? 'PATCH' : 'POST',
      body:payload,
    });
    if (isSlides) takeCustomSlideTemplates(res); else takeCustomUiTemplates(res);
    const savedId = res?.template?.id || ed.id;
    const returnFormKey = ed.formKey;
    const returnFrom = ed.from;
    store.editor = null;
    const live = returnFormKey ? liveBox(returnFormKey) : null;
    if (live && savedId) {
      if (isSlides) openSlideTemplateGallery(live, savedId, returnFrom);
      else openUiTemplateGallery(live, savedId, returnFrom);
    } else {
      closeLightbox();
    }
  } catch (err) {
    ed.saving = false;
    ed.error = err?.message || tr('Could not save template.');
    renderUiTemplateEditor();
  }
}
const submitSlideTemplateForm = formEl => submitUiTemplateForm(formEl);
async function loadModalTemplateDetail(kind, id) {
  const store = customStoreFor(kind);
  const ed = store.editor;
  if (!ed || ed.id !== id) return;
  const apiBase = kind === 'slides' ? '/slide-templates' : '/ui-templates';
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const reqId = (ed.loadSeq = (ed.loadSeq || 0) + 1);
  try {
    const detail = await api(`${apiBase}/${encodeURIComponent(id)}`);
    if (store.editor !== ed || ed.id !== id || ed.loadSeq !== reqId) return;
    if (!detail?.template) throw new Error(tr('Could not load template.'));
    const t = detail.template;
    const prevBase = ed.base || {};
    const snap = {
      label:t.label || '',
      usage:t.usage || '',
      summary:t.summary || '',
      defaultVp:t.defaultVp === 'phone' ? 'phone' : 'desktop',
      thumbDataUrl:'',
      removeThumb:false,
    };
    Object.assign(ed, {
      label:ed.label !== prevBase.label ? ed.label : snap.label,
      usage:ed.usage !== prevBase.usage ? ed.usage : snap.usage,
      summary:ed.summary !== prevBase.summary ? ed.summary : snap.summary,
      html:t.html || '',
      defaultVp:ed.defaultVp !== prevBase.defaultVp ? ed.defaultVp : snap.defaultVp,
      hasThumb:Boolean(t.hasThumb),
      thumbDataUrl:ed.thumbDataUrl !== (prevBase.thumbDataUrl || '') ? ed.thumbDataUrl : '',
      removeThumb:Boolean(ed.removeThumb) !== Boolean(prevBase.removeThumb) ? Boolean(ed.removeThumb) : false,
      updatedAt:t.updatedAt || 0,
      base:{ ...snap },
      loading:false,
      loadError:'',
      error:'',
    });
    renderUiTemplateEditor();
  } catch (err) {
    if (store.editor === ed && ed.id === id && ed.loadSeq === reqId) {
      ed.loading = false;
      ed.loadError = err?.message || tr('Could not load template.');
      ed.error = ed.loadError;
      renderUiTemplateEditor();
    }
  }
}
async function openTemplateModalEditor({ kind = 'ui', id = '', form = null, from = null } = {}) {
  const b = $('#lightbox');
  const isSlides = kind === 'slides';
  if (!b || !customTemplatesHere(kind)) return;
  const store = customStoreFor(kind);
  const prevFormKey = form?.dataset?.comp || (isSlides ? slideGal?.formKey : uiGal?.formKey) || $$('.composer')[0]?.dataset?.comp || '';
  uiGal = null;
  slideGal = null;
  mkLb = null;
  CUSTOM_UI_TPLS.editor = null;
  CUSTOM_SLIDE_TPLS.editor = null;
  if (id) {
    const existing = store.list.find(t => t.id === id) || makeKind(kind, id);
    const snap = {
      label:existing?.label || '',
      usage:existing?.usage || '',
      summary:existing?.summary || '',
      defaultVp:existing?.defaultVp === 'phone' ? 'phone' : 'desktop',
      thumbDataUrl:'',
      removeThumb:false,
    };
    store.editor = {
      kind,
      id,
      ...snap,
      html:'',
      hasThumb:Boolean(existing?.hasThumb),
      updatedAt:existing?.updatedAt || 0,
      base:{ ...snap },
      loading:true,
      loadError:'',
      loadSeq:0,
      saving:false,
      error:'',
      formKey:prevFormKey,
      from,
    };
    renderUiTemplateEditor();
    b.addEventListener('penecho-lightbox-closed', () => {
      const back = store.editor?.from;
      store.editor = null;
      if (back?.isConnected) back.focus({ preventScroll:true });
    }, { once:true });
    await loadModalTemplateDetail(kind, id);
  } else {
    store.editor = {
      kind,
      id:'',
      label:'',
      usage:'',
      summary:'',
      html:'',
      defaultVp:'desktop',
      hasThumb:false,
      updatedAt:0,
      thumbDataUrl:'',
      removeThumb:false,
      loading:false,
      loadError:'',
      saving:false,
      error:'',
      formKey:prevFormKey,
      from,
    };
    renderUiTemplateEditor();
    b.addEventListener('penecho-lightbox-closed', () => {
      const back = store.editor?.from;
      store.editor = null;
      if (back?.isConnected) back.focus({ preventScroll:true });
    }, { once:true });
  }
  b.querySelector('.uit-editor [name="label"]')?.focus?.({ preventScroll:true });
}
function openUiTemplateEditor(opts = {}) { return openTemplateModalEditor({ ...opts, kind:'ui' }); }
function openSlideTemplateEditor(opts = {}) { return openTemplateModalEditor({ ...opts, kind:'slides' }); }
async function deleteCustomTemplateModal(kind, el) {
  const isSlides = kind === 'slides';
  const store = customStoreFor(kind);
  const apiBase = isSlides ? '/slide-templates' : '/ui-templates';
  const id = el?.dataset?.sub || store.editor?.id || (isSlides ? slideGal?.sub : uiGal?.sub) || '';
  if (!id || !customTemplatesHere(kind)) return;
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const tpl = store.list.find(t => t.id === id);
  const msg = tr('Remove "{name}" from your PenEcho instance?').replace('{name}', tpl?.label || id);
  if (typeof confirm === 'function' && !confirm(msg)) return;
  try {
    const res = await api(`${apiBase}/${encodeURIComponent(id)}`, { method:'DELETE' });
    const wasEditor = Boolean(store.editor);
    store.editor = null;
    if (isSlides) takeCustomSlideTemplates(res); else takeCustomUiTemplates(res);
    if (wasEditor) closeLightbox();
  } catch (err) {
    if (typeof toast === 'function') toast(err?.message || tr('Could not remove template.'));
  }
}
ACT['ui-tpl-add'] = el => openUiTemplateEditor({ form:makeFormOf(el), from:el });
ACT['ui-tpl-edit'] = el => openUiTemplateEditor({ id:el.dataset.sub, form:makeFormOf(el), from:el });
ACT['slide-tpl-add'] = el => openSlideTemplateEditor({ form:makeFormOf(el), from:el });
ACT['slide-tpl-edit'] = el => openSlideTemplateEditor({ id:el.dataset.sub, form:makeFormOf(el), from:el });
ACT['ui-tpl-vp'] = el => {
  const ed = activeModalTemplateEditor();
  if (!ed) return;
  ed.defaultVp = el.dataset.vp === 'phone' ? 'phone' : 'desktop';
  renderUiTemplateEditor();
};
ACT['ui-tpl-clear-thumb'] = () => {
  const ed = activeModalTemplateEditor();
  if (!ed) return;
  ed.thumbDataUrl = '';
  ed.removeThumb = true;
  renderUiTemplateEditor();
};
ACT['ui-tpl-delete'] = el => deleteCustomTemplateModal('ui', el);
ACT['slide-tpl-delete'] = el => deleteCustomTemplateModal('slides', el);
ACT['ui-tpl-draft-retry'] = () => {
  const ed = activeModalTemplateEditor();
  if (!ed || !ed.id) return;
  ed.loadError = '';
  ed.error = '';
  ed.loading = true;
  renderUiTemplateEditor();
  return loadModalTemplateDetail(ed.kind === 'slides' ? 'slides' : 'ui', ed.id);
};
ACT['tpl-retry'] = el => {
  const kind = el?.dataset?.kind === 'slides' ? 'slides' : 'ui';
  const store = customStoreFor(kind);
  store.error = '';
  if (kind === 'slides') void loadCustomSlideTemplates({ force:true });
  else void loadCustomUiTemplates({ force:true });
};
ACT['ui-preview'] = el => openUiTemplateGallery(makeFormOf(el), el.dataset.sub, el, el.dataset.color || '');
ACT['ui-browse'] = el => openUiTemplateGallery(makeFormOf(el), '', el);
ACT['ui-gal-pick'] = el => {
  if (!uiGal) return;
  uiGal.sub = el.dataset.sub;
  uiGal.color = uiPalette(uiGal.sub, QS_CARD_COLOR[qsColorKey('ui', uiGal.sub)] || '')?.id || '';
  if (!uiGal.vpPinned) uiGal.vp = makeKind('ui', uiGal.sub)?.defaultVp || 'desktop';
  renderUiGallery();
};
ACT['ui-gal-color'] = el => {
  if (!uiGal) return;
  const pal = uiPalette(uiGal.sub, el.dataset.color);
  if (!pal) return;
  uiGal.color = pal.id;
  QS_CARD_COLOR[qsColorKey('ui', uiGal.sub)] = pal.id;
  const b = $('#lightbox'), frame = b?.querySelector('.uit-frame');
  if (!b) return;
  b.querySelectorAll('.uit-pal-btn').forEach(btn => {
    const on = btn.dataset.color === pal.id;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-checked', String(on));
  });
  if (frame && pal.swatches?.[0]) frame.style.background = pal.swatches[0];
  try { frame?.contentWindow?.postMessage({ type:'penecho-ui-palette', palette:pal.id }, '*'); } catch {}
  uiGallerySyncUse(b);
};
ACT['ui-gal-vp'] = el => {
  if (!uiGal) return;
  uiGal.vp = el.dataset.vp === 'phone' ? 'phone' : el.dataset.vp === 'tablet' ? 'tablet' : 'desktop';
  uiGal.vpPinned = true;
  const b = $('#lightbox'), stage = b?.querySelector('.uit-stage');
  if (!stage) { renderUiGallery(); return; }
  stage.classList.toggle('is-tablet', uiGal.vp === 'tablet');
  stage.classList.toggle('is-phone', uiGal.vp === 'phone');
  b.querySelectorAll('.uit-vp-btn').forEach(btn => {
    const on = btn.dataset.vp === uiGal.vp;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
  });
};
ACT['ui-gal-step'] = el => {
  if (!uiGal) return;
  const list = UI_GALLERY_LIST(), i = list.findIndex(k => k.id === uiGal.sub);
  const d = Number(el.dataset.d) || 1;
  uiGal.sub = list[(i + d + list.length) % list.length].id;
  uiGal.color = uiPalette(uiGal.sub, QS_CARD_COLOR[qsColorKey('ui', uiGal.sub)] || '')?.id || '';
  if (!uiGal.vpPinned) uiGal.vp = makeKind('ui', uiGal.sub)?.defaultVp || 'desktop';
  renderUiGallery();
};
ACT['ui-gal-use'] = () => {
  if (!uiGal) return;
  const { formKey, sub, color } = uiGal;
  uiGal.from = null;
  closeLightbox();
  const form = formKey ? liveBox(formKey) : null;
  if (form) {
    chooseMake(form, 'ui', sub, color);
    if (isQuickAddForm(form) && typeof qsSetAddOpen === 'function') qsSetAddOpen(false, { focus:true });
  } else {
    useTemplateInNewTask('ui', sub, color);
  }
};
