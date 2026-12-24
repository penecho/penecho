// What can be done on the page of designs.
function templatesHelperRepaintList(kind) {
  if (!templatesHelperPageUp(kind)) return;
  const wrap = $(`.tpl-wrap.is-${kind}`);
  const listEl = wrap?.querySelector('.sch-list');
  if (!wrap || !listEl) {
    templatesHelperRepaint(kind);
    return;
  }
  const canCustom = customTemplatesHere(kind);
  const making = S?.route?.template === 'new' && canCustom;
  const selId = making ? '' : (S?.route?.template || '');
  const { filtered, filter } = templateHelperFilterData(kind);
  const pane = wrap.querySelector('.sch-list-pane');
  const paneTop = pane?.scrollTop || 0;
  const listTop = listEl.scrollTop || 0;
  listEl.innerHTML = templateHelperListInnerHTML(kind, { filtered, filter, selId, making });
  listEl.scrollTop = listTop;
  if (pane) pane.scrollTop = paneTop;
  wrap.querySelectorAll('.chl-kind-pill').forEach(btn => {
    const on = (btn.dataset.filter || 'all') === filter;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
  });
}
function templatesHelperPageHTML(kind, p, r) {
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const isSlides = kind === 'slides';
  const hosted = typeof HOSTED !== 'undefined' && HOSTED;
  if (isSlides && hosted) {
    return `<div class="sch-page"><div class="sch-empty"><span class="sch-empty-ic">${ic('slides', 20)}</span><h1>${esc(tr('Slides'))}</h1><p>${esc(tr('Slides work in PenEcho on a computer.'))}</p></div></div>`;
  }
  const store = customStoreFor(kind);
  const st = TPL_HELPER[kind];
  const canCustom = customTemplatesHere(kind);
  if (canCustom && !store.loaded && !store.error && !store.promise) {
    if (isSlides) void loadCustomSlideTemplates();
    else void loadCustomUiTemplates();
  }

  const { all, filter, filtered } = templateHelperFilterData(kind);

  const making = r.template === 'new' && canCustom;
  const waitingCustom = Boolean(!making && r.template && !all.some(t => t.id === r.template) && canCustom && !store.loaded && !store.error);
  const sel = making || waitingCustom ? null : all.find(t => t.id === r.template) || filtered[0] || all[0] || null;
  const want = making ? 'new' : waitingCustom ? r.template : (sel ? sel.id : '');
  if (r.template !== want) {
    S.route = { ...S.route, template:want };
    if (typeof syncHash === 'function') syncHash(true);
  }

  const filterPills = hosted
    ? [['all', 'All'], ['builtin', 'Built-in']]
    : [['all', 'All'], ['yours', 'Yours'], ['builtin', 'Built-in']];
  const filtersHTML = `<div class="chl-filter-bar">
    <div class="chl-search-wrap">${ic('search', 14)}<input type="search" class="chl-search" id="tplSearch-${kind}" data-tpl-search="${kind}" value="${esc(st.query)}" placeholder="${esc(tr(isSlides ? 'Search slide templates…' : 'Search UI templates…'))}" aria-label="${esc(tr(isSlides ? 'Search slide templates' : 'Search UI templates'))}" autocomplete="off"></div>
    <div class="chl-kind-pills" role="group" aria-label="${esc(tr('Filter templates'))}">${filterPills.map(([k, label]) => `<button type="button" class="chl-kind-pill${filter === k ? ' on' : ''}" data-act="tpl-filter" data-kind="${kind}" data-filter="${k}" aria-pressed="${filter === k}">${esc(tr(label))}</button>`).join('')}</div>
  </div>`;

  const errBanner = store.error
    ? `<div class="tpl-err-banner" role="alert"><span>${esc(store.error)}</span><button type="button" class="btn sm" data-act="tpl-retry" data-kind="${kind}">${esc(tr('Try again'))}</button></div>`
    : '';

  const listInnerHTML = templateHelperListInnerHTML(kind, { filtered, filter, selId:sel?.id, making });

  const detailHTML = waitingCustom
    ? `<div class="sch-page"><div class="sch-loading" role="status"><span class="spin"></span><span>${esc(tr('Loading…'))}</span></div></div>`
    : templateHelperDetailHTML(kind, sel, making);

  return `<div class="sch-wrap chl-wrap tpl-wrap is-${kind}">
    <div class="sch-list-pane">
      ${filtersHTML}
      ${errBanner}
      <div class="sch-list" role="list" aria-label="${esc(tr(isSlides ? 'Slide templates' : 'UI Design templates'))}">${listInnerHTML}</div>
    </div>
    <div class="sch-detail tpl-detail" id="tplDetail-${kind}">${detailHTML}</div>
  </div>`;
}
function uiDesignsPageHTML(p, r) { return templatesHelperPageHTML('ui', p, r); }
function slidesPageHTML(p, r) { return templatesHelperPageHTML('slides', p, r); }

function openTemplatesHelper(kind, id, { mode = '' } = {}) {
  if (kind === 'slides' && typeof HOSTED !== 'undefined' && HOSTED) return;
  if (typeof closeMenu === 'function') closeMenu();
  if ($('#lightbox') && !$('#lightbox').hidden && typeof closeLightbox === 'function') closeLightbox();
  const goNow = () => {
    const view = tplViewName(kind);
    const st = TPL_HELPER[kind];
    if (mode) st.mode = mode;
    else if (id === 'new') st.mode = 'edit';
    else st.mode = 'preview';
    st.slide = 1;
    st.color = '';
    const alreadyUp = templatesHelperPageUp(kind);
    const store = customStoreFor(kind);
    if (customTemplatesHere(kind) && (!alreadyUp || !store.loaded || Boolean(store.error))) {
      if (kind === 'slides') void loadCustomSlideTemplates({ force:true });
      else void loadCustomUiTemplates({ force:true });
    }
    const route = { view, ...(id ? { template:id } : {}) };
    if (alreadyUp) {
      S.route = route;
      if (typeof syncHash === 'function') syncHash(true);
      if (typeof render === 'function') render();
      return;
    }
    if (typeof go === 'function') go(route);
  };
  if (templatesHelperPageUp(kind)) templateHelperLeave(kind, goNow);
  else templateHelperLeaveAny(goNow);
}
function openUiDesigns(id, opts) { openTemplatesHelper('ui', id, opts); }
function openSlides(id, opts) { openTemplatesHelper('slides', id, opts); }

async function saveTemplateHelperForm(form) {
  const kind = form?.dataset?.kind === 'slides' ? 'slides' : 'ui';
  const isSlides = kind === 'slides';
  const st = TPL_HELPER[kind];
  const d = st.draft;
  if (!d || st.saving || d.loading || d.loadError) return;
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const errEl = $('#tplError', form);
  const say = msg => { d.error = msg || ''; if (errEl) { errEl.hidden = !msg; errEl.textContent = msg || ''; } };
  say('');
  const label = d.label.trim();
  if (!label) { say(tr('Give this template a name.')); $('#tplLabel', form)?.focus(); return; }
  if (!d.html.trim()) { say(tr('Upload or paste the template HTML.')); $('#tplHtml', form)?.focus(); return; }
  const isEdit = d.id !== 'new';
  st.saving = true;
  const saveBtn = $('#tplSave', form);
  if (saveBtn) saveBtn.disabled = true;
  try {
    const payload = {
      label,
      usage:d.usage.trim(),
      summary:d.summary.trim(),
      html:d.html,
      ...(!isSlides ? { defaultVp:d.defaultVp === 'phone' ? 'phone' : 'desktop' } : {}),
      ...(d.thumbDataUrl ? { thumbDataUrl:d.thumbDataUrl } : {}),
      ...(isEdit && d.removeThumb ? { removeThumb:true } : {}),
    };
    const res = await api(isEdit ? `${tplApiBase(kind)}/${encodeURIComponent(d.id)}` : tplApiBase(kind), {
      method:isEdit ? 'PATCH' : 'POST',
      body:payload,
    });
    if (isSlides) takeCustomSlideTemplates(res); else takeCustomUiTemplates(res);
    const savedId = res?.template?.id || d.id;
    st.draft = null;
    st.mode = 'preview';
    st.color = '';
    st.slide = 1;
    S.route = { view:tplViewName(kind), template:savedId };
    if (typeof syncHash === 'function') syncHash(true);
    if (typeof render === 'function') render();
  } catch (err) {
    say(err?.message || tr('Could not save template.'));
    if (saveBtn) saveBtn.disabled = false;
  } finally {
    st.saving = false;
  }
}

ACT['open-ui-designs'] = el => openUiDesigns(el?.dataset?.sub || (S.route?.view === 'ui-designs' ? S.route.template : undefined));
ACT['open-slides'] = el => openSlides(el?.dataset?.sub || (S.route?.view === 'slides' ? S.route.template : undefined));
ACT['new-ui-template'] = () => openUiDesigns('new', { mode:'edit' });
ACT['new-slide-template'] = () => openSlides('new', { mode:'edit' });
ACT['tpl-select'] = el => {
  const kind = el.dataset.kind === 'slides' ? 'slides' : 'ui';
  const id = el.dataset.id;
  if (!id || (S.route?.view === tplViewName(kind) && S.route.template === id)) return;
  openTemplatesHelper(kind, id, { mode:'preview' });
};
ACT['tpl-filter'] = el => {
  const kind = el.dataset.kind === 'slides' ? 'slides' : 'ui';
  TPL_HELPER[kind].filter = el.dataset.filter || 'all';
  templatesHelperRepaintList(kind);
};
ACT['tpl-draft-retry'] = el => {
  const kind = el?.dataset?.kind === 'slides' ? 'slides' : 'ui';
  const st = TPL_HELPER[kind];
  const id = el?.dataset?.id || st.draft?.id || '';
  if (!id || id === 'new' || st.draft?.id !== id) return;
  st.draft.loadError = '';
  st.draft.error = '';
  st.draft.loading = true;
  templatesHelperRepaint(kind);
  return loadTemplateHelperDetail(kind, id);
};
ACT['tpl-mode'] = el => {
  const kind = el.dataset.kind === 'slides' ? 'slides' : 'ui';
  const next = el.dataset.mode === 'edit' ? 'edit' : 'preview';
  if (TPL_HELPER[kind].mode === next) return;
  if (next === 'preview') {
    templateHelperLeave(kind, () => { TPL_HELPER[kind].mode = 'preview'; templatesHelperRepaint(kind); });
  } else {
    TPL_HELPER[kind].mode = 'edit';
    TPL_HELPER[kind].draft = null;
    templatesHelperRepaint(kind);
  }
};
ACT['tpl-color'] = el => {
  const kind = el.dataset.kind === 'slides' ? 'slides' : 'ui';
  const id = el.dataset.id || S.route?.template;
  const pal = makePalette(kind, id, el.dataset.color);
  if (!pal) return;
  TPL_HELPER[kind].color = pal.id;
  QS_CARD_COLOR[qsColorKey(kind, id)] = pal.id;
  const detail = $(`#tplDetail-${kind}`), frame = detail?.querySelector('.tpl-frame');
  if (!detail) return;
  detail.querySelectorAll('.uit-pal-btn').forEach(btn => {
    const on = btn.dataset.color === pal.id;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-checked', String(on));
  });
  if (frame && pal.swatches?.[0]) frame.style.background = pal.swatches[0];
  try {
    frame?.contentWindow?.postMessage({ type:kind === 'slides' ? 'penecho-slide-palette' : 'penecho-ui-palette', palette:pal.id }, '*');
  } catch {}
};
ACT['tpl-vp'] = el => {
  const st = TPL_HELPER.ui;
  st.vp = el.dataset.vp === 'phone' ? 'phone' : el.dataset.vp === 'tablet' ? 'tablet' : 'desktop';
  st.vpPinned = true;
  const detail = $('#tplDetail-ui'), stage = detail?.querySelector('.tpl-stage');
  if (!stage) { templatesHelperRepaint('ui'); return; }
  stage.classList.toggle('is-tablet', st.vp === 'tablet');
  stage.classList.toggle('is-phone', st.vp === 'phone');
  detail.querySelectorAll('[data-act="tpl-vp"]').forEach(btn => {
    const on = btn.dataset.vp === st.vp;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
  });
};
ACT['tpl-slide-go'] = el => {
  const detail = $('#tplDetail-slides'), frame = detail?.querySelector('.tpl-frame');
  if (!detail) return;
  const total = Math.max(1, Number(TPL_HELPER.slides.total) || 5);
  const n = Math.max(1, Math.min(total, Number(el.dataset.slide) || 1));
  templateHelperSyncSlidePage(detail, n);
  try { frame?.contentWindow?.postMessage({ type:'penecho-slide-go', slide:n }, '*'); } catch {}
};
ACT['tpl-slide-page'] = el => {
  const total = Math.max(1, Number(TPL_HELPER.slides.total) || 5);
  const d = Number(el.dataset.d) || 1;
  const next = ((TPL_HELPER.slides.slide - 1 + d + total) % total) + 1;
  ACT['tpl-slide-go']({ dataset:{ slide:String(next) } });
};
ACT['tpl-use-task'] = el => {
  const kind = el.dataset.kind === 'slides' ? 'slides' : 'ui';
  const id = el.dataset.id || S.route?.template || '';
  if (!id || id === 'new') return;
  useTemplateInNewTask(kind, id, TPL_HELPER[kind].color || '');
};
ACT['tpl-fullscreen'] = el => {
  const kind = el.dataset.kind === 'slides' ? 'slides' : 'ui';
  const id = el.dataset.id || S.route?.template || '';
  if (!id || id === 'new') return;
  if (kind === 'slides') openSlideTemplateGallery(null, id, el, TPL_HELPER.slides.color || '', TPL_HELPER.slides.slide || 1);
  else openUiTemplateGallery(null, id, el, TPL_HELPER.ui.color || '');
};
function uniqueTemplateCopyLabel(kind, sourceLabel, copySuffix) {
  const existing = tplGalleryList(kind);
  const takenLabels = new Set(existing.map(t => String(t.label || '').trim().toLowerCase()).filter(Boolean));
  const takenIds = new Set(existing.map(t => String(t.id || '').trim().toLowerCase()).filter(Boolean));
  const src = String(sourceLabel || '').trim();
  const suffix = String(copySuffix || 'Copy').trim();
  const slugOf = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  const isTaken = candidate => {
    const low = candidate.toLowerCase();
    const slug = slugOf(candidate);
    return takenLabels.has(low) || Boolean(slug && takenIds.has(slug));
  };
  const build = n => {
    const tail = n === 1 ? ` ${suffix}` : ` ${suffix} ${n}`;
    const headMax = Math.max(1, 60 - tail.length);
    return `${src.slice(0, headMax).trimEnd()}${tail}`.slice(0, 60).trim();
  };
  let candidate = build(1);
  if (!isTaken(candidate)) return candidate;
  for (let n = 2; n < 1000; n++) {
    candidate = build(n);
    if (!isTaken(candidate)) return candidate;
  }
  return build(Date.now() % 10000);
}
ACT['tpl-customize'] = async el => {
  const kind = el.dataset.kind === 'slides' ? 'slides' : 'ui';
  const id = el.dataset.id || '';
  if (!id || !customTemplatesHere(kind)) return;
  const cur = makeKind(kind, id);
  if (!cur || cur.id === 'auto') return;
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const copySuffix = tr('Copy');
  let html = '';
  try {
    const resp = await fetch(tplHtmlUrl(kind, cur.id));
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    html = await resp.text();
  } catch (err) {
    if (typeof toast === 'function') toast(err?.message || tr('Could not load built-in template HTML.'));
    return;
  }
  templateHelperLeave(kind, () => {
    const baseLabel = uniqueTemplateCopyLabel(kind, cur.label, copySuffix);
    const snap = {
      label:baseLabel,
      usage:cur.usage || '',
      summary:cur.summary || '',
      html,
      defaultVp:cur.defaultVp === 'phone' ? 'phone' : 'desktop',
      hasThumb:false,
      thumbDataUrl:'',
      removeThumb:false,
      updatedAt:0,
    };
    TPL_HELPER[kind].draft = { id:'new', ...snap, base:templateHelperSnapshot(kind, null), loading:false, loadError:'', error:'' };
    TPL_HELPER[kind].mode = 'edit';
    S.route = { view:tplViewName(kind), template:'new' };
    if (typeof syncHash === 'function') syncHash(true);
    if (typeof render === 'function') render();
  });
};
ACT['tpl-ask'] = el => {
  const kind = el.dataset.kind === 'slides' ? 'slides' : 'ui';
  const id = el.dataset.id || '';
  const item = id ? customStoreFor(kind).list.find(t => t.id === id) || null : null;
  templateHelperAskAI(kind, item);
};
ACT['tpl-def-vp'] = el => {
  const kind = el.dataset.kind === 'slides' ? 'slides' : 'ui';
  const d = TPL_HELPER[kind]?.draft;
  if (!d) return;
  d.defaultVp = el.dataset.vp === 'phone' ? 'phone' : 'desktop';
  templatesHelperRepaint(kind);
};
ACT['tpl-clear-thumb'] = el => {
  const kind = el.dataset.kind === 'slides' ? 'slides' : 'ui';
  const d = TPL_HELPER[kind]?.draft;
  if (!d) return;
  d.thumbDataUrl = '';
  d.removeThumb = true;
  templatesHelperRepaint(kind);
};
ACT['tpl-delete'] = el => {
  const kind = el.dataset.kind === 'slides' ? 'slides' : 'ui';
  const isSlides = kind === 'slides';
  const id = el.dataset.id || S.route?.template || '';
  const tpl = customStoreFor(kind).list.find(t => t.id === id);
  if (!tpl || !customTemplatesHere(kind)) return;
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const runDelete = async () => {
    const res = await api(`${tplApiBase(kind)}/${encodeURIComponent(id)}`, { method:'DELETE' });
    TPL_HELPER[kind].draft = null;
    TPL_HELPER[kind].mode = 'preview';
    if (isSlides) takeCustomSlideTemplates(res); else takeCustomUiTemplates(res);
    if (templatesHelperPageUp(kind)) {
      S.route = { view:tplViewName(kind) };
      if (typeof syncHash === 'function') syncHash(true);
      if (typeof render === 'function') render();
    }
  };
  if (typeof challengerConfirm === 'function') {
    challengerConfirm({
      title:tr('Remove this template?'),
      name:tpl.label,
      words:tr('This custom template and its HTML file will be removed from your PenEcho instance.'),
      go:tr('Remove'),
      run:runDelete,
    });
  } else if (typeof confirm !== 'function' || confirm(tr('Remove "{name}" from your PenEcho instance?').replace('{name}', tpl.label))) {
    void runDelete();
  }
};

function syncNewTemplateHeading(form, kind, label) {
  if (!form || form.dataset.id !== 'new') return;
  const heading = form.querySelector('.tpl-title-row .sch-title');
  if (!heading) return;
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const trimmed = String(label || '').trim();
  heading.textContent = trimmed || tr(kind === 'slides' ? 'New slide template' : 'New UI template');
  heading.classList.toggle('is-auto', !trimmed);
}
function readHelperHtmlFile(kind, file, form) {
  if (!file) return;
  const d = TPL_HELPER[kind]?.draft;
  if (!d || d.loading || d.loadError) return;
  const reader = new FileReader();
  reader.onload = () => {
    const text = String(reader.result || '');
    d.html = text;
    if (!d.label.trim()) {
      const guessed = extractHtmlTitleClient(text) || file.name.replace(/\.(?:html?|htm)$/i, '').replace(/[-_]+/g, ' ').trim();
      if (guessed) d.label = guessed.slice(0, 60);
    }
    if (form) {
      const htmlEl = $('#tplHtml', form); if (htmlEl) htmlEl.value = d.html;
      const lblEl = $('#tplLabel', form); if (lblEl && !lblEl.value.trim()) lblEl.value = d.label;
      syncNewTemplateHeading(form, kind, d.label);
      templateEditorSyncPreviewMeta(form, kind);
      const saveBtn = $('#tplSave', form);
      const sel = d.id !== 'new' ? customStoreFor(kind).list.find(t => t.id === d.id) : null;
      if (saveBtn) saveBtn.disabled = Boolean(TPL_HELPER[kind].saving || d.loading || d.loadError) || !templateHelperDirty(kind, sel, d);
    }
  };
  reader.readAsText(file);
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  const onTplField = e => {
    const t = e.target;
    if (!t) return;
    if (t.dataset?.tplSearch) {
      if (e.isComposing) return;
      const kind = t.dataset.tplSearch === 'slides' ? 'slides' : 'ui';
      if (TPL_HELPER[kind].query === t.value) return;
      TPL_HELPER[kind].query = t.value;
      templatesHelperRepaintList(kind);
      return;
    }
    if (t.classList?.contains('tpl-html-file') && t.files?.[0]) {
      const kind = t.dataset.kind === 'slides' ? 'slides' : 'ui';
      readHelperHtmlFile(kind, t.files[0], t.closest('#tplForm'));
      t.value = '';
      return;
    }
    if (t.classList?.contains('tpl-thumb-file') && t.files?.[0]) {
      const kind = t.dataset.kind === 'slides' ? 'slides' : 'ui';
      const d = TPL_HELPER[kind]?.draft;
      if (!d) return;
      const reader = new FileReader();
      reader.onload = () => {
        d.thumbDataUrl = String(reader.result || '');
        d.removeThumb = false;
        templatesHelperRepaint(kind);
      };
      reader.readAsDataURL(t.files[0]);
      t.value = '';
      return;
    }
    const form = t.closest?.('#tplForm');
    if (!form) return;
    const kind = form.dataset.kind === 'slides' ? 'slides' : 'ui';
    const d = TPL_HELPER[kind]?.draft;
    if (!d) return;
    if (t.id === 'tplLabel') { d.label = t.value; syncNewTemplateHeading(form, kind, d.label); }
    else if (t.id === 'tplUsage') d.usage = t.value;
    else if (t.id === 'tplSummary') d.summary = t.value;
    else if (t.id === 'tplHtml') { d.html = t.value; templateEditorSyncPreviewMeta(form, kind); }
    const sel = d.id !== 'new' ? customStoreFor(kind).list.find(x => x.id === d.id) : null;
    const saveBtn = $('#tplSave', form);
    if (saveBtn) saveBtn.disabled = Boolean(TPL_HELPER[kind].saving || d.loading || d.loadError) || !templateHelperDirty(kind, sel, d);
    const errEl = $('#tplError', form);
    if (errEl && !d.loadError) errEl.hidden = true;
  };
  document.addEventListener('input', onTplField);
  document.addEventListener('change', onTplField);
  document.addEventListener('compositionend', e => {
    const t = e.target;
    if (!t?.dataset?.tplSearch) return;
    const kind = t.dataset.tplSearch === 'slides' ? 'slides' : 'ui';
    TPL_HELPER[kind].query = t.value;
    templatesHelperRepaintList(kind);
  });
  document.addEventListener('submit', e => {
    const form = e.target?.closest?.('#tplForm');
    if (!form) return;
    e.preventDefault();
    void saveTemplateHelperForm(form);
  });
  document.addEventListener('dragover', e => {
    const dz = e.target?.closest?.('.tpl-drop');
    if (!dz) return;
    e.preventDefault();
    dz.classList.add('is-over');
  });
  document.addEventListener('dragleave', e => {
    const dz = e.target?.closest?.('.tpl-drop');
    if (!dz) return;
    dz.classList.remove('is-over');
  });
  document.addEventListener('drop', e => {
    const dz = e.target?.closest?.('.tpl-drop');
    if (!dz) return;
    e.preventDefault();
    dz.classList.remove('is-over');
    const file = e.dataTransfer?.files?.[0];
    if (file) readHelperHtmlFile(dz.dataset.kind === 'slides' ? 'slides' : 'ui', file, dz.closest('#tplForm'));
  });
}
