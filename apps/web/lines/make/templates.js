// The person's own page and slide templates.
function takeCustomUiTemplates(answer) {
  if (!answer || typeof answer !== 'object') return;
  const prevLoaded = CUSTOM_UI_TPLS.loaded;
  const prevSig = CUSTOM_UI_TPLS.sig;
  const prevCanRun = CUSTOM_UI_TPLS.canRun;
  const prevError = CUSTOM_UI_TPLS.error;
  if (answer.canRun === false) CUSTOM_UI_TPLS.canRun = false;
  else if (answer.canRun === true) CUSTOM_UI_TPLS.canRun = true;
  const list = Array.isArray(answer.templates) ? answer.templates.filter(t => t && t.id && t.label).map(t => ({
    id:String(t.id),
    label:String(t.label),
    usage:String(t.usage || ''),
    summary:String(t.summary || ''),
    tokens:String(t.tokens || ''),
    defaultVp:t.defaultVp === 'phone' ? 'phone' : 'desktop',
    palettes:Array.isArray(t.palettes) ? t.palettes : [],
    custom:true,
    hasThumb:Boolean(t.hasThumb),
    updatedAt:Number(t.updatedAt) || 0,
  })) : [];
  const nextSig = JSON.stringify(list);
  CUSTOM_UI_TPLS.list = list;
  CUSTOM_UI_TPLS.sig = nextSig;
  CUSTOM_UI_TPLS.loaded = true;
  CUSTOM_UI_TPLS.error = '';
  CUSTOM_UI_TPLS.at = Date.now();
  MAKES.ui.kinds = [BUILTIN_UI_KINDS[0], ...list, ...BUILTIN_UI_KINDS.slice(1)];
  if (!prevLoaded || prevSig !== nextSig || prevCanRun !== CUSTOM_UI_TPLS.canRun || Boolean(prevError)) {
    refreshCustomUiTemplateViews();
  }
}
function loadCustomUiTemplates({ force = false, maxAge = 30000 } = {}) {
  if (!customUiTemplatesHere() || typeof api !== 'function') return Promise.resolve([]);
  if (CUSTOM_UI_TPLS.promise) return CUSTOM_UI_TPLS.promise;
  if (!force && CUSTOM_UI_TPLS.loaded && !CUSTOM_UI_TPLS.error && Date.now() - CUSTOM_UI_TPLS.at < maxAge) return Promise.resolve(CUSTOM_UI_TPLS.list);
  CUSTOM_UI_TPLS.promise = api('/ui-templates').then(res => {
    takeCustomUiTemplates(res);
    return CUSTOM_UI_TPLS.list;
  }, err => {
    if (err?.status === 404 || err?.status === 409) {
      CUSTOM_UI_TPLS.canRun = false;
      CUSTOM_UI_TPLS.loaded = true;
      CUSTOM_UI_TPLS.error = '';
    } else {
      CUSTOM_UI_TPLS.error = err?.message || 'Could not load custom UI templates.';
    }
    CUSTOM_UI_TPLS.at = Date.now();
    refreshCustomUiTemplateViews();
    return CUSTOM_UI_TPLS.list;
  }).finally(() => { CUSTOM_UI_TPLS.promise = null; });
  return CUSTOM_UI_TPLS.promise;
}
function takeCustomSlideTemplates(answer) {
  if (!answer || typeof answer !== 'object') return;
  const prevLoaded = CUSTOM_SLIDE_TPLS.loaded;
  const prevSig = CUSTOM_SLIDE_TPLS.sig;
  const prevCanRun = CUSTOM_SLIDE_TPLS.canRun;
  const prevError = CUSTOM_SLIDE_TPLS.error;
  if (answer.canRun === false) CUSTOM_SLIDE_TPLS.canRun = false;
  else if (answer.canRun === true) CUSTOM_SLIDE_TPLS.canRun = true;
  const list = Array.isArray(answer.templates) ? answer.templates.filter(t => t && t.id && t.label).map(t => ({
    id:String(t.id),
    label:String(t.label),
    usage:String(t.usage || ''),
    summary:String(t.summary || ''),
    tokens:String(t.tokens || ''),
    slides:Array.isArray(t.slides) && t.slides.length ? t.slides.map(s => String(s)) : ['Slide 1'],
    slideCount:Number(t.slideCount) || (Array.isArray(t.slides) && t.slides.length ? t.slides.length : 1),
    palettes:Array.isArray(t.palettes) ? t.palettes : [],
    custom:true,
    hasThumb:Boolean(t.hasThumb),
    updatedAt:Number(t.updatedAt) || 0,
  })) : [];
  const nextSig = JSON.stringify(list);
  CUSTOM_SLIDE_TPLS.list = list;
  CUSTOM_SLIDE_TPLS.sig = nextSig;
  CUSTOM_SLIDE_TPLS.loaded = true;
  CUSTOM_SLIDE_TPLS.error = '';
  CUSTOM_SLIDE_TPLS.at = Date.now();
  MAKES.slides.kinds = [BUILTIN_SLIDE_KINDS[0], ...list, ...BUILTIN_SLIDE_KINDS.slice(1)];
  if (!prevLoaded || prevSig !== nextSig || prevCanRun !== CUSTOM_SLIDE_TPLS.canRun || Boolean(prevError)) {
    refreshCustomSlideTemplateViews();
  }
}
function loadCustomSlideTemplates({ force = false, maxAge = 30000 } = {}) {
  if (!customSlideTemplatesHere() || typeof api !== 'function') return Promise.resolve([]);
  if (CUSTOM_SLIDE_TPLS.promise) return CUSTOM_SLIDE_TPLS.promise;
  if (!force && CUSTOM_SLIDE_TPLS.loaded && !CUSTOM_SLIDE_TPLS.error && Date.now() - CUSTOM_SLIDE_TPLS.at < maxAge) return Promise.resolve(CUSTOM_SLIDE_TPLS.list);
  CUSTOM_SLIDE_TPLS.promise = api('/slide-templates').then(res => {
    takeCustomSlideTemplates(res);
    return CUSTOM_SLIDE_TPLS.list;
  }, err => {
    if (err?.status === 404 || err?.status === 409) {
      CUSTOM_SLIDE_TPLS.canRun = false;
      CUSTOM_SLIDE_TPLS.loaded = true;
      CUSTOM_SLIDE_TPLS.error = '';
    } else {
      CUSTOM_SLIDE_TPLS.error = err?.message || 'Could not load custom slide templates.';
    }
    CUSTOM_SLIDE_TPLS.at = Date.now();
    refreshCustomSlideTemplateViews();
    return CUSTOM_SLIDE_TPLS.list;
  }).finally(() => { CUSTOM_SLIDE_TPLS.promise = null; });
  return CUSTOM_SLIDE_TPLS.promise;
}
// penecho.ai makes no slides: its AI reads only text and pictures, and Cloud has no document service to read Excel or PDF.
// An Ask made with Slides on a computer still shows its tag there; choosing it again is refused.
const makeOffered = kind => Boolean(MAKES[kind]) && !(HOSTED && kind === 'slides');
// The same order as the Quick Start gallery's tabs (UI Design, Slides, Diagram, Explorer, Note card), so + reads the same everywhere.
const MAKE_ORDER = ['ui', 'slides', 'diagram', 'explorer', 'card'].filter(makeOffered);
const QS_MAKE_ORDER = ['ui', 'slides', 'diagram', 'explorer', 'card'].filter(makeOffered);
const makeKind = (m, sub) => MAKES[m.kind || m]?.kinds.find(k => k.id === sub) || MAKES[m.kind || m]?.kinds[0];
const hasPalettes = kind => kind === 'ui' || kind === 'slides';
const makePalettes = (kind, sub) => makeKind(kind, sub)?.palettes || [];
const makePalette = (kind, sub, color) => { const list = makePalettes(kind, sub); return list.find(p => p.id === color) || list[0] || null; };
const uiPalettes = sub => makePalettes('ui', sub);
const uiPalette = (sub, color) => makePalette('ui', sub, color);
const slidePalettes = sub => makePalettes('slides', sub);
const slidePalette = (sub, color) => makePalette('slides', sub, color);
const QS_CARD_COLOR = Object.create(null);
const qsColorKey = (kind, sub) => `${kind}:${sub}`;
const qsCardColor = (c, kind, sub) => {
  if (typeof sub === 'undefined') { sub = kind; kind = 'ui'; }
  if (c?.flags?.make?.kind === kind && c.flags.make.sub === sub && c.flags.make.color) return makePalette(kind, sub, c.flags.make.color)?.id || '';
  return makePalette(kind, sub, QS_CARD_COLOR[qsColorKey(kind, sub)] || '')?.id || '';
};
const makeWords = make => {
  const m = MAKES[make?.kind]; if (!m) return '';
  const k = makeKind(make.kind, make.sub);
  if (k.id === 'auto') {
    if (make?.sub && make.sub !== 'auto' && make.subLabel) {
      return `${m.label} · ${make.subLabel}${make.colorLabel ? ` · ${make.colorLabel}` : ''}`;
    }
    return m.label;
  }
  if (hasPalettes(make.kind) && make.color) {
    const pal = makePalette(make.kind, k.id, make.color);
    if (pal) return `${m.label} · ${k.label} · ${pal.label}`;
  }
  return `${m.label} · ${k.label}`;
};
// The thumbnails are the templates' own, as the slide rules have them. Relative, so penecho.ai finds them under /canvas/.
const SLIDE_ART = id => `lines/ppt/${id}.jpg`;
const SLIDE_HTML = id => {
  const k = makeKind('slides', id);
  if (k?.custom) return customUiApiUrl(`/slide-templates/${encodeURIComponent(id)}/preview`);
  return `lines/ppt/${id}.html`;
};
const UI_TEMPLATE_ART = id => `lines/ui-templates/${id}.jpg`;
const UI_TEMPLATE_HTML = id => {
  const k = makeKind('ui', id);
  if (k?.custom) return customUiApiUrl(`/ui-templates/${encodeURIComponent(id)}/preview`);
  return `lines/ui-templates/${id}.html`;
};
function customUiFallbackSvg(k) {
  const sw = k?.palettes?.[0]?.swatches || ['#F8FAFC', '#FFFFFF', '#0F172A', '#2563EB'];
  const [bg, surf, ink, acc] = sw;
  const title = String(k?.label || 'Custom').slice(0, 18);
  return `<svg viewBox="0 0 160 90" fill="none" aria-hidden="true"><rect width="160" height="90" fill="${esc(bg)}"/><rect x="10" y="10" width="140" height="70" rx="6" fill="${esc(surf)}" stroke="${esc(ink)}" stroke-opacity=".14"/><rect x="18" y="19" width="38" height="5" rx="2.5" fill="${esc(acc)}"/><rect x="18" y="29" width="76" height="4" rx="2" fill="${esc(ink)}" opacity=".72"/><rect x="18" y="37" width="54" height="3" rx="1.5" fill="${esc(ink)}" opacity=".34"/><rect x="18" y="48" width="56" height="22" rx="4" fill="${esc(bg)}" stroke="${esc(ink)}" stroke-opacity=".1"/><rect x="80" y="48" width="62" height="22" rx="4" fill="${esc(bg)}" stroke="${esc(ink)}" stroke-opacity=".1"/><circle cx="136" cy="21" r="4" fill="${esc(acc)}" opacity=".85"/><text x="24" y="62" font-size="7.5" font-weight="600" fill="${esc(ink)}" opacity=".65" font-family="-apple-system,BlinkMacSystemFont,sans-serif">${esc(title)}</text></svg>`;
}
function customSlideFallbackSvg(k) {
  const sw = k?.palettes?.[0]?.swatches || ['#F8FAFC', '#FFFFFF', '#0F172A', '#2563EB'];
  const [bg, surf, ink, acc] = sw;
  const title = String(k?.label || 'Custom').slice(0, 18);
  const cnt = Array.isArray(k?.slides) && k.slides.length ? k.slides.length : 1;
  return `<svg viewBox="0 0 160 90" fill="none" aria-hidden="true"><rect width="160" height="90" fill="${esc(bg)}"/><rect x="10" y="10" width="140" height="70" rx="4" fill="${esc(surf)}" stroke="${esc(ink)}" stroke-opacity=".15"/><rect x="10" y="10" width="140" height="5" fill="${esc(acc)}"/><rect x="20" y="24" width="68" height="6" rx="2" fill="${esc(ink)}" opacity=".8"/><rect x="20" y="34" width="46" height="3.5" rx="1.5" fill="${esc(ink)}" opacity=".38"/><rect x="20" y="47" width="54" height="24" rx="3" fill="${esc(bg)}" stroke="${esc(ink)}" stroke-opacity=".12"/><rect x="82" y="47" width="58" height="24" rx="3" fill="${esc(bg)}" stroke="${esc(ink)}" stroke-opacity=".12"/><text x="25" y="62" font-size="7" font-weight="600" fill="${esc(ink)}" opacity=".7" font-family="-apple-system,BlinkMacSystemFont,sans-serif">${esc(title)}</text><text x="132" y="28" text-anchor="end" font-size="7" font-weight="700" fill="${esc(acc)}" font-family="-apple-system,BlinkMacSystemFont,sans-serif">${cnt}P</text></svg>`;
}
function uiTemplateArtHTML(sub, { card = false } = {}) {
  const k = makeKind('ui', sub);
  if (k?.custom) {
    if (k.hasThumb) {
      const url = `${customUiApiUrl(`/ui-templates/${encodeURIComponent(k.id)}/thumb`)}${k.updatedAt ? `?v=${k.updatedAt}` : ''}`;
      return `<img src="${url}" alt="" ${card ? 'decoding="async"' : 'loading="lazy"'}>`;
    }
    return customUiFallbackSvg(k);
  }
  return `<img src="${UI_TEMPLATE_ART(sub)}" alt="" ${card ? 'decoding="async"' : 'loading="lazy"'}>`;
}
function slideTemplateArtHTML(sub, { card = false } = {}) {
  const k = makeKind('slides', sub);
  if (k?.custom) {
    if (k.hasThumb) {
      const url = `${customUiApiUrl(`/slide-templates/${encodeURIComponent(k.id)}/thumb`)}${k.updatedAt ? `?v=${k.updatedAt}` : ''}`;
      return `<img src="${url}" alt="" ${card ? 'decoding="async"' : 'loading="lazy"'}>`;
    }
    return customSlideFallbackSvg(k);
  }
  return `<img src="${SLIDE_ART(sub)}" alt="" ${card ? 'decoding="async"' : 'loading="lazy"'}>`;
}
const templateArtHTML = (kind, sub, opts) => (kind === 'slides' ? slideTemplateArtHTML(sub, opts) : uiTemplateArtHTML(sub, opts));
const SHOWCASE_ART = (kind, sub) => `lines/showcases/${kind}-${sub}.jpg`;
const SHOWCASE_HTML = (kind, sub) => `lines/showcases/${kind}-${sub}.html`;
const hasShowcase = (kind, sub) => (kind === 'diagram' || kind === 'explorer' || kind === 'card') && Boolean(sub) && sub !== 'auto';
