// The part of the box where a kind is chosen.
// ---------- Small pictures of each kind ----------
// On tokens, so the pictures stay clear in dark mode (dark.css).
const MK_O = 'var(--accent-label)', MK_G = 'var(--mk-line, #94a3b8)', MK_D = 'var(--mk-ink, #334155)', MK_W = 'var(--paper, #fff)';
function makePic(kind, sub) {
  const s = b => `<svg width="88" height="50" viewBox="0 0 88 50" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${b}</svg>`;
  if (kind === 'slides' && sub !== 'auto') return slideTemplateArtHTML(sub, { card:false });
  if (kind === 'ui' && sub !== 'auto') return uiTemplateArtHTML(sub, { card:false });
  if (hasShowcase(kind, sub)) return `<img src="${SHOWCASE_ART(kind, sub)}" alt="" loading="lazy">`;
  const O = MK_O, G = MK_G, D = MK_D, W = MK_W;
  const P = {
    auto:`<path d="M44 12l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" fill="${O}" opacity=".85"/><path d="M62 10l1.3 3.4 3.4 1.3-3.4 1.3L62 19.4l-1.3-3.4-3.4-1.3 3.4-1.3zM27 30l1 2.6 2.6 1-2.6 1L27 37.2l-1-2.6-2.6-1 2.6-1z" fill="${O}" opacity=".5"/>`,
    architecture:`<rect x="8" y="8" width="20" height="12" rx="3" stroke="${D}" stroke-width="1.4"/><rect x="34" y="19" width="20" height="12" rx="3" stroke="${O}" stroke-width="1.6"/><rect x="60" y="8" width="20" height="12" rx="3" stroke="${D}" stroke-width="1.4"/><ellipse cx="70" cy="33" rx="9" ry="3" stroke="${D}" stroke-width="1.4"/><path d="M61 33v8c0 1.7 4 3 9 3s9-1.3 9-3v-8" stroke="${D}" stroke-width="1.4"/><path d="M28 16l6 6M54 22l6-4M54 28l6 5" stroke="${G}" stroke-width="1.3"/>`,
    workflow:`<rect x="4" y="19" width="16" height="12" rx="6" stroke="${D}" stroke-width="1.4"/><rect x="26" y="19" width="16" height="12" rx="2" stroke="${D}" stroke-width="1.4"/><path d="M56 15l9 10-9 10-9-10z" stroke="${O}" stroke-width="1.6"/><rect x="70" y="19" width="15" height="12" rx="6" stroke="${D}" stroke-width="1.4"/><path d="M20 25h6M42 25h5M65 25h5" stroke="${G}" stroke-width="1.3"/>`,
    sequence:`<rect x="6" y="5" width="18" height="8" rx="2" stroke="${D}" stroke-width="1.3"/><rect x="35" y="5" width="18" height="8" rx="2" stroke="${D}" stroke-width="1.3"/><rect x="64" y="5" width="18" height="8" rx="2" stroke="${D}" stroke-width="1.3"/><path d="M15 13v33M44 13v33M73 13v33" stroke="${G}" stroke-width="1.1" stroke-dasharray="2 2"/><path d="M15 21h27m-3-2.5 3 2.5-3 2.5M44 29h27m-3-2.5 3 2.5-3 2.5" stroke="${O}" stroke-width="1.5"/><path d="M71 38H17m3-2.5-3 2.5 3 2.5" stroke="${D}" stroke-width="1.3"/>`,
    explain:`<rect x="10" y="6" width="68" height="38" rx="3" stroke="${D}" stroke-width="1.3"/><path d="M16 36c8-2 12-14 22-16s14 6 22-4 12-6 12-6" stroke="${O}" stroke-width="1.7"/><path d="M16 12h20M16 16h12" stroke="${G}" stroke-width="1.5"/>`,
    process:`<rect x="10" y="6" width="68" height="38" rx="3" stroke="${D}" stroke-width="1.3"/><rect x="15" y="13" width="16" height="10" rx="2" stroke="${O}" stroke-width="1.4"/><rect x="36" y="13" width="16" height="10" rx="2" stroke="${D}" stroke-width="1.2"/><rect x="57" y="13" width="16" height="10" rx="2" stroke="${D}" stroke-width="1.2"/><path d="M31 18h5M52 18h5M15 31h58M15 36h38" stroke="${G}" stroke-width="1.4"/>`,
    try:`<rect x="10" y="6" width="68" height="38" rx="3" stroke="${D}" stroke-width="1.3"/><path d="M18 34v-6M28 34v-10M38 34v-14M48 34v-9M58 34v-17M68 34v-12" stroke="${O}" stroke-width="4"/><path d="M18 40h52" stroke="${G}" stroke-width="1.5"/><circle cx="46" cy="40" r="3" fill="${W}" stroke="${D}" stroke-width="1.4"/>`,
    knowledge:`<rect x="30" y="4" width="28" height="42" rx="3" fill="${W}" stroke="${D}" stroke-width="1.3"/><rect x="30" y="4" width="28" height="9" rx="3" fill="${O}" opacity=".85" stroke="none"/><path d="M35 19h18M35 24h18M35 29h12M35 36h8" stroke="${G}" stroke-width="1.5"/>`,
    flashcards:`<rect x="22" y="10" width="26" height="36" rx="3" fill="${W}" stroke="${G}" stroke-width="1.2" transform="rotate(-8 35 28)"/><rect x="40" y="10" width="26" height="36" rx="3" fill="${W}" stroke="${G}" stroke-width="1.2" transform="rotate(8 53 28)"/><rect x="31" y="6" width="26" height="38" rx="3" fill="${W}" stroke="${D}" stroke-width="1.3"/><text x="44" y="31" text-anchor="middle" font-size="15" font-weight="700" fill="${O}" stroke="none" font-family="-apple-system,sans-serif">?</text>`,
    work:`<rect x="30" y="4" width="28" height="42" rx="3" fill="${W}" stroke="${D}" stroke-width="1.3"/><rect x="34" y="11" width="5" height="5" rx="1" stroke="${O}" stroke-width="1.3"/><rect x="34" y="21" width="5" height="5" rx="1" stroke="${O}" stroke-width="1.3"/><rect x="34" y="31" width="5" height="5" rx="1" stroke="${D}" stroke-width="1.2"/><path d="M42 13.5h12M42 23.5h10M42 33.5h11" stroke="${G}" stroke-width="1.5"/><path d="M35 13.5l1.2 1.2 2-2.4M35 23.5l1.2 1.2 2-2.4" stroke="${O}" stroke-width="1.2"/>`,
    meetcue:`<rect x="10" y="6" width="68" height="38" rx="3" stroke="${D}" stroke-width="1.3"/><rect x="15" y="13" width="18" height="15" rx="4" stroke="${O}" stroke-width="1.5"/><path d="M19 28v5l5-5" stroke="${O}" stroke-width="1.5"/><path d="M24 17.2l1 2.3 2.3 1-2.3 1-1 2.3-1-2.3-2.3-1 2.3-1z" fill="${O}" stroke="none"/><path d="M39 15h31M39 22h25M39 29h29M39 36h18" stroke="${G}" stroke-width="1.5"/>`,
  };
  return s(P[sub] || '');
}
// Crisp 16:9 vector & raster artwork for the calm Quick Start + panel and large preview modal.
function makeCardPic(kind, sub) {
  if (kind === 'slides' && sub !== 'auto') return slideTemplateArtHTML(sub, { card:true });
  if (kind === 'ui' && sub !== 'auto') return uiTemplateArtHTML(sub, { card:true });
  if (hasShowcase(kind, sub)) return `<img src="${SHOWCASE_ART(kind, sub)}" alt="" decoding="async">`;
  const O = 'var(--accent)', OL = 'var(--accent-label)', D = 'var(--mk-ink, #334155)', G = 'var(--mk-line, #94a3b8)', S = 'var(--mk-soft, #e2e8f0)', C = 'var(--mk-card, #ffffff)', B = 'var(--mk-bg, #f8fafc)';
  const wrap = b => `<svg viewBox="0 0 160 90" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="160" height="90" fill="${B}"/>${b}</svg>`;
  const P = {
    architecture:`<rect x="14" y="16" width="36" height="22" rx="5" fill="${C}" stroke="${D}" stroke-width="1.4"/><rect x="20" y="24" width="16" height="3" rx="1.5" fill="${D}" opacity=".75"/><rect x="20" y="30" width="24" height="2.4" rx="1.2" fill="${G}" opacity=".7"/><rect x="62" y="34" width="38" height="24" rx="5" fill="${C}" stroke="${O}" stroke-width="1.8"/><rect x="69" y="42" width="18" height="3.2" rx="1.6" fill="${OL}"/><rect x="69" y="48.5" width="24" height="2.4" rx="1.2" fill="${G}" opacity=".75"/><rect x="112" y="14" width="34" height="20" rx="5" fill="${C}" stroke="${D}" stroke-width="1.4"/><rect x="118" y="22" width="20" height="3" rx="1.5" fill="${D}" opacity=".7"/><ellipse cx="129" cy="56" rx="15" ry="5" fill="${C}" stroke="${D}" stroke-width="1.4"/><path d="M114 56v14c0 2.8 6.7 5 15 5s15-2.2 15-5V56" fill="${C}" stroke="${D}" stroke-width="1.4"/><path d="M114 63c0 2.8 6.7 5 15 5s15-2.2 15-5" stroke="${G}" stroke-width="1.1"/><path d="M50 27h6a4 4 0 0 1 4 4v11h2M100 42h6a4 4 0 0 0 4-4V24h2M100 50h8a4 4 0 0 1 4 4v5h2" stroke="${G}" stroke-width="1.4"/><circle cx="62" cy="42" r="2" fill="${O}"/><circle cx="112" cy="24" r="2" fill="${G}"/><circle cx="114" cy="59" r="2" fill="${G}"/>`,
    workflow:`<rect x="10" y="35" width="28" height="20" rx="10" fill="${C}" stroke="${D}" stroke-width="1.4"/><rect x="17" y="43.5" width="14" height="3" rx="1.5" fill="${D}" opacity=".75"/><rect x="48" y="34" width="28" height="22" rx="5" fill="${C}" stroke="${D}" stroke-width="1.4"/><rect x="54" y="41" width="16" height="3" rx="1.5" fill="${D}" opacity=".75"/><rect x="54" y="47" width="12" height="2.4" rx="1.2" fill="${G}"/><path d="M98 29l15 16-15 16-15-16z" fill="${C}" stroke="${O}" stroke-width="1.8"/><rect x="93" y="43.5" width="10" height="3" rx="1.5" fill="${OL}"/><rect x="124" y="21" width="26" height="18" rx="9" fill="${C}" stroke="${O}" stroke-width="1.5"/><rect x="131" y="28.5" width="12" height="3" rx="1.5" fill="${OL}"/><rect x="124" y="53" width="26" height="18" rx="9" fill="${C}" stroke="${D}" stroke-width="1.3"/><rect x="131" y="60.5" width="12" height="3" rx="1.5" fill="${G}"/><path d="M38 45h10M76 45h7M113 45h5v-15h6M113 45h5v17h6" stroke="${G}" stroke-width="1.4"/>`,
    sequence:`<rect x="14" y="10" width="32" height="14" rx="4" fill="${C}" stroke="${D}" stroke-width="1.3"/><rect x="64" y="10" width="32" height="14" rx="4" fill="${C}" stroke="${O}" stroke-width="1.5"/><rect x="114" y="10" width="32" height="14" rx="4" fill="${C}" stroke="${D}" stroke-width="1.3"/><rect x="21" y="15.5" width="18" height="3" rx="1.5" fill="${D}" opacity=".75"/><rect x="71" y="15.5" width="18" height="3" rx="1.5" fill="${OL}"/><rect x="121" y="15.5" width="18" height="3" rx="1.5" fill="${D}" opacity=".75"/><path d="M30 24v56M80 24v56M130 24v56" stroke="${G}" stroke-width="1.2" stroke-dasharray="3 3"/><rect x="77" y="34" width="6" height="34" rx="2" fill="${S}" stroke="${O}" stroke-width="1.1"/><path d="M30 37h44m-4-3 4 3-4 3" stroke="${O}" stroke-width="1.6"/><path d="M83 49h44m-4-3 4 3-4 3" stroke="${O}" stroke-width="1.6"/><path d="M127 61H86m4-3-4 3 4 3" stroke="${D}" stroke-width="1.3" stroke-dasharray="3 2"/><path d="M74 71H33m4-3-4 3 4 3" stroke="${D}" stroke-width="1.4"/>`,
    explain:`<rect x="16" y="12" width="128" height="66" rx="7" fill="${C}" stroke="${D}" stroke-width="1.3"/><rect x="26" y="21" width="34" height="4" rx="2" fill="${D}" opacity=".8"/><rect x="26" y="28" width="22" height="2.8" rx="1.4" fill="${G}" opacity=".75"/><path d="M26 66H134" stroke="${S}" stroke-width="1.2"/><path d="M28 65 C50 64, 62 56, 82 44 C100 33, 114 26, 132 22" stroke="${O}" stroke-width="2.2"/><path d="M28 65 C50 64, 62 56, 82 44 C100 33, 114 26, 132 22 L132 65 Z" fill="${O}" opacity=".1"/><circle cx="82" cy="44" r="3.5" fill="${C}" stroke="${O}" stroke-width="1.8"/><rect x="89" y="33" width="26" height="10" rx="3" fill="${S}"/><rect x="93" y="36.8" width="18" height="2.6" rx="1.3" fill="${OL}"/>`,
    process:`<rect x="16" y="12" width="128" height="66" rx="7" fill="${C}" stroke="${D}" stroke-width="1.3"/><rect x="24" y="22" width="28" height="16" rx="4" fill="${B}" stroke="${O}" stroke-width="1.5"/><rect x="66" y="22" width="28" height="16" rx="4" fill="${B}" stroke="${D}" stroke-width="1.3"/><rect x="108" y="22" width="28" height="16" rx="4" fill="${B}" stroke="${D}" stroke-width="1.3"/><path d="M52 30h14M94 30h14" stroke="${G}" stroke-width="1.4"/><rect x="24" y="48" width="52" height="20" rx="4" fill="${B}" stroke="${S}" stroke-width="1.2"/><rect x="84" y="48" width="52" height="20" rx="4" fill="${B}" stroke="${S}" stroke-width="1.2"/>`,
    try:`<rect x="16" y="12" width="128" height="66" rx="7" fill="${C}" stroke="${D}" stroke-width="1.3"/><rect x="28" y="42" width="10" height="16" rx="2.5" fill="${O}" opacity=".35"/><rect x="44" y="34" width="10" height="24" rx="2.5" fill="${O}" opacity=".5"/><rect x="60" y="26" width="10" height="32" rx="2.5" fill="${O}" opacity=".7"/><rect x="76" y="30" width="10" height="28" rx="2.5" fill="${O}" opacity=".6"/><rect x="92" y="20" width="10" height="38" rx="2.5" fill="${O}" opacity=".9"/><rect x="108" y="25" width="10" height="33" rx="2.5" fill="${O}" opacity=".75"/><rect x="124" y="33" width="10" height="25" rx="2.5" fill="${O}" opacity=".5"/><path d="M28 68h104" stroke="${S}" stroke-width="3.5"/><path d="M28 68h58" stroke="${O}" stroke-width="3.5"/><circle cx="86" cy="68" r="5" fill="${C}" stroke="${O}" stroke-width="2"/>`,
    knowledge:`<rect x="44" y="10" width="72" height="70" rx="7" fill="${C}" stroke="${D}" stroke-width="1.3"/><path d="M44 17a7 7 0 0 1 7-7h58a7 7 0 0 1 7 7v9H44z" fill="${O}" opacity=".9"/><rect x="54" y="16" width="34" height="3.5" rx="1.7" fill="#fff" opacity=".92"/><rect x="54" y="35" width="52" height="3.2" rx="1.6" fill="${D}" opacity=".75"/><rect x="54" y="43" width="44" height="2.8" rx="1.4" fill="${G}" opacity=".8"/><rect x="54" y="50" width="48" height="2.8" rx="1.4" fill="${G}" opacity=".65"/><rect x="54" y="60" width="52" height="11" rx="3.5" fill="${B}" stroke="${S}" stroke-width="1.1"/><rect x="60" y="64.2" width="28" height="2.6" rx="1.3" fill="${OL}"/>`,
    flashcards:`<rect x="26" y="18" width="46" height="58" rx="6" fill="${C}" stroke="${G}" stroke-width="1.2" transform="rotate(-9 49 47)"/><rect x="88" y="18" width="46" height="58" rx="6" fill="${C}" stroke="${G}" stroke-width="1.2" transform="rotate(9 111 47)"/><rect x="54" y="11" width="52" height="68" rx="7" fill="${C}" stroke="${D}" stroke-width="1.4"/><rect x="65" y="21" width="30" height="3" rx="1.5" fill="${G}" opacity=".6"/><text x="80" y="55" text-anchor="middle" font-size="26" font-weight="700" fill="${OL}" stroke="none" font-family="-apple-system,sans-serif">?</text><rect x="68" y="66" width="24" height="3" rx="1.5" fill="${S}"/>`,
    work:`<rect x="44" y="10" width="72" height="70" rx="7" fill="${C}" stroke="${D}" stroke-width="1.3"/><rect x="54" y="20" width="36" height="3.8" rx="1.9" fill="${D}" opacity=".82"/><path d="M54 29h52" stroke="${S}" stroke-width="1.2"/><rect x="54" y="36" width="9" height="9" rx="2.2" fill="${O}" opacity=".14" stroke="${O}" stroke-width="1.4"/><path d="M56.5 40.5l1.8 1.8 3.2-3.6" stroke="${O}" stroke-width="1.5"/><rect x="68" y="39" width="36" height="3" rx="1.5" fill="${D}" opacity=".75"/><rect x="54" y="51" width="9" height="9" rx="2.2" fill="${O}" opacity=".14" stroke="${O}" stroke-width="1.4"/><path d="M56.5 55.5l1.8 1.8 3.2-3.6" stroke="${O}" stroke-width="1.5"/><rect x="68" y="54" width="28" height="3" rx="1.5" fill="${D}" opacity=".75"/><rect x="54" y="66" width="9" height="9" rx="2.2" fill="${C}" stroke="${G}" stroke-width="1.3"/><rect x="68" y="69" width="32" height="3" rx="1.5" fill="${G}" opacity=".8"/>`,
  };
  return wrap(P[sub] || '');
}
// What each chip shows in the row that Make with AI opens.
const MAKE_FRONT = { diagram:'architecture', explorer:'explain', slides:'investor', card:'knowledge', ui:'precision-saas', meetcue:'meetcue' };

// ---------- The box ----------
const makeBox = form => comp(form.dataset.comp);
const makeFormOf = el => el?.closest?.('.composer') || el?.closest?.('.qs-dock')?.querySelector?.('.composer') || null;
const isQuickAddForm = form => Boolean(form && (form.dataset.on === 'quick-start' || (form.dataset.on === 'newline' && form.closest?.('.qs-dock')?.querySelector?.('#qsAdd'))));
const chipsHere = form => form.dataset.preview === '1';
const chipsInBar = form => chipsHere(form) && !isQuickAddForm(form) && (typeof EMBED === 'undefined' || !EMBED);
const meetcueHere = () => !HOSTED?.read;
function makeChipsHTML(form, c) {
  const on = c.flags.make?.kind, panel = c.panel === 'meetcue';
  const chip = (kind, label, icon, act, extra = '') => `<button type="button" class="cmp-chip on" data-act="${act}" data-kind="${kind}" aria-pressed="true" title="${esc(label)}"${extra}>${ic(icon, 16)}<span>${esc(label)}</span></button>`;
  if (on && MAKES[on]) return chip(on, MAKES[on].label, MAKES[on].icon, 'make-chip');
  if (panel && meetcueHere()) return chip('meetcue', 'MeetCue', 'meetcue', 'make-meetcue');
  return '';
}
// What to make and MeetCue live inside + so the composer bar stays uncluttered.
function meetcuePlusItems(form) {
  if (!meetcueHere()) return [];
  const c = makeBox(form);
  return [{
    label:'MeetCue',
    icon:'meetcue',
    on:c.panel === 'meetcue',
    fn:() => ACT['make-meetcue'](form),
  }];
}
function makePlusItems(form) {
  const c = makeBox(form), on = c.flags.make?.kind;
  return MAKE_ORDER.map(k => ({
    label:MAKES[k].label,
    icon:MAKES[k].icon,
    on:on === k,
    fn:() => { if (c.flags.make?.kind === k) clearMake(form); else chooseMake(form, k); },
  }));
}
const closeX = (label, act = 'make-close') => `<button type="button" class="cmp-make-x" data-act="${act}" aria-label="${esc(label)}" title="${esc(label)}">${ic('x', 15)}</button>`;
// On Quick Start, an active template choice shows as one calm pill chip (plus a compact 4-color palette bar for UI Design & Slides)
// while the full visual catalog lives inside the unified + panel below the composer.
function qsMakeActiveHTML(form, c) {
  const m = c.flags.make;
  if (!m || !MAKES[m.kind]) return '';
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const cat = MAKES[m.kind], cur = makeKind(m.kind, m.sub);
  const isLive = hasPalettes(m.kind) && cur.id !== 'auto';
  const isShowcase = hasShowcase(m.kind, cur.id);
  const pals = isLive ? makePalettes(m.kind, cur.id) : [];
  const activePal = pals.length ? makePalette(m.kind, cur.id, m.color) : null;
  const label = cur.id === 'auto'
    ? `${tr(cat.label)} · ${tr('AI picks')}`
    : activePal ? `${tr(cat.label)} · ${tr(cur.label)} · ${activePal.label}` : `${tr(cat.label)} · ${tr(cur.label)}`;
  const previewAct = m.kind === 'ui' ? 'ui-preview' : m.kind === 'slides' ? 'slide-preview' : 'qs-preview-kind';
  const previewBtn = cur.id !== 'auto'
    ? `<button type="button" class="qs-make-chip-btn" data-act="${previewAct}" data-kind="${m.kind}" data-sub="${cur.id}"${activePal ? ` data-color="${activePal.id}"` : ''} title="${esc(tr(isLive || isShowcase ? 'Live preview' : 'Preview'))}" aria-label="${esc(tr(isLive || isShowcase ? 'Live preview' : 'Preview'))}">${ic('eye', 13)}</button>`
    : '';
  const colorBar = pals.length ? `<div class="qs-make-colors" role="radiogroup" aria-label="${esc(tr('Color palette'))}"><span class="qs-make-colors-lbl">${esc(tr('Color'))}</span>${pals.map(p => {
    const on = activePal?.id === p.id;
    return `<button type="button" class="cmp-color-btn${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-act="make-color" data-color="${p.id}" title="${esc(p.label)}"><span class="cmp-swatch" aria-hidden="true"><i style="background:${p.swatches[0]}"></i><i style="background:${p.swatches[3]}"></i></span><span>${esc(p.label)}</span></button>`;
  }).join('')}</div>` : '';
  return `<div class="qs-make-active">
    <div class="qs-make-chip-row">
      <span class="qs-make-chip">
        <button type="button" class="qs-make-chip-open" data-act="qs-open-make-tab" data-tab="${m.kind}" title="${esc(tr(cat.label))}">${ic(cat.icon, 13.5)}<span class="qs-make-chip-label">${esc(label)}</span></button>
        ${previewBtn}
        <button type="button" class="qs-make-chip-x" data-act="make-close" aria-label="${esc(`Clear ${cat.label}`)}" title="${esc(`Clear ${cat.label}`)}">${ic('x', 11.5)}</button>
      </span>
    </div>
    ${colorBar}
  </div>`;
}
function qsAddCatBodyHTML(form, c, catId) {
  // A Challengers or Skills tab: how it works, then one card each (skills.js).
  if (typeof kitTab === 'function' && kitTab(catId)) return kitBodyHTML(form, c, catId);
  const cat = MAKES[catId];
  if (!cat) return '';
  const tr = typeof linesT === 'function' ? linesT : v => v;
  if (catId === 'ui' && customUiTemplatesHere() && !CUSTOM_UI_TPLS.loaded && !CUSTOM_UI_TPLS.error && !CUSTOM_UI_TPLS.promise) {
    void loadCustomUiTemplates();
  }
  if (catId === 'slides' && customSlideTemplatesHere() && !CUSTOM_SLIDE_TPLS.loaded && !CUSTOM_SLIDE_TPLS.error && !CUSTOM_SLIDE_TPLS.promise) {
    void loadCustomSlideTemplates();
  }
  const hasAuto = cat.kinds.some(k => k.id === 'auto');
  const autoOn = c.flags.make?.kind === catId && c.flags.make?.sub === 'auto';
  const embed = typeof EMBED !== 'undefined' && EMBED;
  const addBtn = catId === 'ui' && customUiTemplatesHere()
    ? `<button type="button" class="qs-add-tpl-btn" data-act="ui-tpl-add" title="${esc(tr('Add your own UI template'))}">${ic('plus', 13)}<span>${esc(tr('Add template'))}</span></button>`
    : catId === 'slides' && customSlideTemplatesHere()
      ? `<button type="button" class="qs-add-tpl-btn" data-act="slide-tpl-add" title="${esc(tr('Add your own slide template'))}">${ic('plus', 13)}<span>${esc(tr('Add template'))}</span></button>`
      : '';
  const manageBtn = !embed && (catId === 'ui' || (catId === 'slides' && !(typeof HOSTED !== 'undefined' && HOSTED)))
    ? `<button type="button" class="qs-manage-tpl-btn" data-act="${catId === 'slides' ? 'open-slides' : 'open-ui-designs'}" title="${esc(tr('Manage in Helpers'))}"><span>${esc(tr('Manage'))}</span></button>`
    : '';
  const aiPill = hasAuto
    ? `<button type="button" class="qs-ai-pill${autoOn ? ' is-on' : ''}" data-act="qs-pick-make" data-kind="${catId}" data-sub="auto" aria-pressed="${autoOn}">${ic(autoOn ? 'check' : 'spark', 13)}<span>${esc(tr('AI picks'))}</span></button>`
    : '';
  const customErr = (catId === 'ui' && CUSTOM_UI_TPLS.error) ? CUSTOM_UI_TPLS.error
    : (catId === 'slides' && CUSTOM_SLIDE_TPLS.error) ? CUSTOM_SLIDE_TPLS.error : '';
  const errBanner = customErr
    ? `<div class="uit-load-err" role="alert"><span>${esc(customErr)}</span><button type="button" class="btn sm" data-act="tpl-retry" data-kind="${catId}">${esc(tr('Try again'))}</button></div>`
    : '';
  const items = cat.kinds.filter(k => k.id !== 'auto');
  const isLive = hasPalettes(catId);
  const cards = items.map(k => {
    const on = c.flags.make?.kind === catId && c.flags.make?.sub === k.id;
    const pals = isLive ? (k.palettes || []) : [];
    const activeColor = isLive ? qsCardColor(c, catId, k.id) : '';
    const activePal = isLive ? makePalette(catId, k.id, activeColor) : null;
    const thumbAct = catId === 'ui' ? 'ui-preview' : catId === 'slides' ? 'slide-preview' : 'qs-preview-kind';
    const slideCnt = catId === 'slides' && Array.isArray(k.slides) && k.slides.length ? k.slides.length : 5;
    const badgeLabel = catId === 'slides' ? (slideCnt === 5 ? tr('5-slide preview') : `${slideCnt}-slide preview`) : (isLive || hasShowcase(catId, k.id)) ? tr('Live preview') : tr('Preview');
    const subText = k.usage || k.sub || '';
    const palRow = pals.length ? `<div class="qs-card-pals" role="group" aria-label="${esc(`${tr(k.label)} ${tr('Color palette')}`)}"><span class="qs-card-dots">${pals.map(p => {
      const pOn = activePal?.id === p.id;
      return `<button type="button" class="qs-card-dot${pOn ? ' is-on' : ''}" data-act="qs-card-color" data-kind="${catId}" data-sub="${k.id}" data-color="${p.id}" aria-pressed="${pOn}" title="${esc(p.label)}" aria-label="${esc(`${tr(k.label)} · ${p.label}`)}"><i style="background:${p.swatches[0]}"></i><i style="background:${p.swatches[3]}"></i></button>`;
    }).join('')}</span><span class="qs-card-pal-name">${esc(activePal?.label || '')}</span></div>` : '';
    return `<article class="qs-card${on ? ' is-on' : ''}" data-card-kind="${catId}" data-card-sub="${k.id}">
      <button type="button" class="qs-card-thumb" data-act="${thumbAct}" data-kind="${catId}" data-sub="${k.id}"${activeColor ? ` data-color="${activeColor}"` : ''} aria-label="${esc(`${badgeLabel} ${k.custom ? k.label : tr(k.label)}`)}">
        ${makeCardPic(catId, k.id)}
        <span class="qs-zoom-hint" aria-hidden="true">${ic('expand', 11)}</span>
        <span class="qs-zoom-badge" aria-hidden="true">${ic('expand', 11)}<span>${esc(badgeLabel)}</span></span>
      </button>
      <div class="qs-card-foot">
        <div class="qs-card-top">
          <div class="qs-card-meta">
            <span class="qs-card-name-row"><span class="qs-card-name">${esc(k.custom ? k.label : tr(k.label))}</span>${k.custom ? `<span class="qs-card-yours">${esc(tr('Yours'))}</span>` : ''}</span>
            ${subText ? `<span class="qs-card-sub" title="${esc(subText)}">${esc(subText)}</span>` : ''}
          </div>
          <button type="button" class="qs-card-use" data-act="qs-pick-make" data-kind="${catId}" data-sub="${k.id}" aria-pressed="${on}" aria-label="${esc(`${on ? tr('Selected') : tr('Use')} ${k.custom ? k.label : tr(k.label)}`)}">${on ? ic('check', 12) : esc(tr('Use'))}</button>
        </div>
        ${palRow}
      </div>
    </article>`;
  }).join('');
  return `<div class="qs-cat-bar"><p class="qs-cat-note">${esc(tr(cat.note || ''))}</p><div class="qs-cat-actions">${manageBtn}${addBtn}${aiPill}</div></div>${errBanner}
    <div class="qs-grid-scroll"><div class="qs-grid">${cards}</div></div>`;
}
function qsAddPanelHTML(form, c, activeTab = 'ui') {
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const kit = typeof kitTabs === 'function' ? kitTabs(form) : [];
  const fallbackTab = QS_MAKE_ORDER[0] || (kit.includes('workflows') ? 'workflows' : 'ui');
  const tab = QS_MAKE_ORDER.includes(activeTab) || kit.includes(activeTab) ? activeTab : fallbackTab;
  const showCanvas = typeof can !== 'function' || can('canvas');
  const showMeet = meetcueHere();
  const mcOpen = c.panel === 'meetcue';
  const attachBtns = [
    `<button type="button" class="qs-attach-btn" data-act="qs-add-attach">${ic('clip', 14)}<span>${esc(tr('Images or files'))}</span></button>`,
    showCanvas ? `<button type="button" class="qs-attach-btn" data-act="qs-add-canvas">${ic('scribble', 14)}<span>${esc(tr('New canvas'))}</span></button>` : '',
    showMeet ? `<button type="button" class="qs-attach-btn${mcOpen ? ' is-on' : ''}" data-act="qs-add-meetcue" aria-pressed="${mcOpen}">${ic('meetcue', 14)}<span>${esc(tr('Meeting from MeetCue'))}</span></button>` : '',
  ].filter(Boolean).join('');
  const attachBar = `<div class="qs-attach-bar" role="group" aria-label="${esc(tr('Attach'))}"><span class="qs-attach-label">${esc(tr('Attach'))}</span>${attachBtns}</div>`;
  if (mcOpen && showMeet) {
    return `${attachBar}<div class="qs-add-mc">${mcBoxHTML(form)}</div>`;
  }
  const tabs = QS_MAKE_ORDER.map(id => {
    const m = MAKES[id], cur = tab === id, picked = c.flags.make?.kind === id;
    const cnt = m.kinds.filter(k => k.id !== 'auto').length;
    return `<button type="button" class="qs-tab" role="tab" aria-selected="${cur}" data-act="qs-add-tab" data-tab="${id}">${ic(m.icon, 14)}<span>${esc(tr(m.label))}</span><span class="qs-tab-cnt">${cnt}</span>${picked ? '<span class="qs-tab-dot" aria-hidden="true"></span>' : ''}</button>`;
  }).join('');
  return `${attachBar}
    ${kit.length ? kitTabsHTML(form, c, tab) : ''}<div class="qs-tabs-wrap" role="tablist" aria-label="${esc(tr('Create with template'))}">${tabs}</div>
    <div class="qs-cat-body" id="qsCatBody" role="tabpanel" aria-label="${esc(tr(MAKES[tab]?.label || (kit.includes(tab) ? KIT[tab].many : '')))}">${qsAddCatBodyHTML(form, c, tab)}</div>`;
}
function makePanelHTML(form, c) {
  if (isQuickAddForm(form)) return qsMakeActiveHTML(form, c);
  const m = c.flags.make;
  if (m) {
    const kinds = MAKES[m.kind].kinds, cur = makeKind(m.kind, m.sub);
    const isRich = hasPalettes(m.kind);
    const eyeAct = m.kind === 'slides' ? 'slide-preview' : m.kind === 'ui' ? 'ui-preview' : 'qs-preview-kind';
    const browseAct = m.kind === 'slides' ? 'slide-browse' : 'ui-browse';
    const items = kinds.map(k => {
      const on = k.id === cur.id;
      const btn = `<button type="button" class="cmp-kind ${on ? 'on' : ''}" role="radio" aria-checked="${on}" data-act="make-kind" data-sub="${k.id}"><span class="cmp-kind-pic">${makePic(m.kind, k.id)}</span><span>${esc(k.label)}</span></button>`;
      if (k.id === 'auto' || (!isRich && !hasShowcase(m.kind, k.id))) return btn;
      return `<div class="cmp-kind-slot">${btn}<button type="button" class="cmp-kind-eye" data-act="${eyeAct}"${eyeAct === 'qs-preview-kind' ? ` data-kind="${m.kind}"` : ''} data-sub="${k.id}" title="Preview ${esc(k.label)}" aria-label="Preview ${esc(k.label)}">${ic('eye', 13)}</button></div>`;
    }).join('');
    if (isRich) {
      const tr = typeof linesT === 'function' ? linesT : v => v;
      const embed = typeof EMBED !== 'undefined' && EMBED;
      if (m.kind === 'ui' && customUiTemplatesHere() && !CUSTOM_UI_TPLS.loaded && !CUSTOM_UI_TPLS.error && !CUSTOM_UI_TPLS.promise) {
        void loadCustomUiTemplates();
      }
      if (m.kind === 'slides' && customSlideTemplatesHere() && !CUSTOM_SLIDE_TPLS.loaded && !CUSTOM_SLIDE_TPLS.error && !CUSTOM_SLIDE_TPLS.promise) {
        void loadCustomSlideTemplates();
      }
      const browse = `<button type="button" class="cmp-make-browse" data-act="${browseAct}" title="${esc(tr('Browse live templates'))}" aria-label="${esc(tr('Browse live templates'))}">${ic('eye', 14)}<span>${esc(tr('Browse'))}</span></button>`;
      const addTpl = m.kind === 'ui' && customUiTemplatesHere()
        ? `<button type="button" class="cmp-make-browse is-add" data-act="ui-tpl-add" title="${esc(tr('Add your own UI template'))}" aria-label="${esc(tr('Add template'))}">${ic('plus', 13)}<span>${esc(tr('Add'))}</span></button>`
        : m.kind === 'slides' && customSlideTemplatesHere()
          ? `<button type="button" class="cmp-make-browse is-add" data-act="slide-tpl-add" title="${esc(tr('Add your own slide template'))}" aria-label="${esc(tr('Add template'))}">${ic('plus', 13)}<span>${esc(tr('Add'))}</span></button>`
          : '';
      const manageTpl = !embed && (m.kind === 'ui' || (m.kind === 'slides' && !(typeof HOSTED !== 'undefined' && HOSTED)))
        ? `<button type="button" class="cmp-make-browse" data-act="${m.kind === 'slides' ? 'open-slides' : 'open-ui-designs'}" title="${esc(tr('Manage in Helpers'))}" aria-label="${esc(tr('Manage in Helpers'))}"><span>${esc(tr('Manage'))}</span></button>`
        : '';
      const pals = cur.id !== 'auto' ? makePalettes(m.kind, cur.id) : [];
      const activePal = pals.length ? makePalette(m.kind, cur.id, m.color) : null;
      const colorBar = pals.length ? `<div class="cmp-ui-colors" role="radiogroup" aria-label="Color palette"><span class="cmp-ui-colors-lbl">Color</span>${pals.map(p => {
        const on = activePal?.id === p.id;
        return `<button type="button" class="cmp-color-btn${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-act="make-color" data-color="${p.id}" title="${esc(p.label)}"><span class="cmp-swatch" aria-hidden="true"><i style="background:${p.swatches[0]}"></i><i style="background:${p.swatches[3]}"></i></span><span>${esc(p.label)}</span></button>`;
      }).join('')}</div>` : '';
      const customErr = (m.kind === 'ui' && CUSTOM_UI_TPLS.error) ? CUSTOM_UI_TPLS.error
        : (m.kind === 'slides' && CUSTOM_SLIDE_TPLS.error) ? CUSTOM_SLIDE_TPLS.error : '';
      const errBanner = customErr
        ? `<div class="uit-load-err" role="alert"><span>${esc(customErr)}</span><button type="button" class="btn sm" data-act="tpl-retry" data-kind="${m.kind}">${esc(tr('Try again'))}</button></div>`
        : '';
      return `<div class="cmp-make-row"><div class="cmp-kinds is-${m.kind}" role="radiogroup" aria-label="${esc(MAKES[m.kind].label)}">${items}</div><div class="cmp-make-end">${closeX(`Clear ${MAKES[m.kind].label}`)}<div class="cmp-make-end-btns">${addTpl}${browse}${manageTpl}</div></div></div>${errBanner}${colorBar}`;
    }
    return `<div class="cmp-kinds" role="radiogroup" aria-label="${esc(MAKES[m.kind].label)}">${items}${closeX(`Clear ${MAKES[m.kind].label}`)}</div>`;
  }
  if (c.panel === 'pick') {
    const all = [...MAKE_ORDER.map(k => [k, MAKES[k].label, 'make-chip']), ...(meetcueHere() ? [['meetcue', 'MeetCue', 'make-meetcue']] : [])];
    return `<div class="cmp-kinds is-pick" aria-label="What to make">${all.map(([k, label, act]) => `<button type="button" class="cmp-kind" data-act="${act}" data-kind="${k}"><span class="cmp-kind-pic">${makePic(k, MAKE_FRONT[k])}</span><span>${esc(label)}</span></button>`).join('')}${closeX('Close', 'make-close')}</div>`;
  }
  if (c.panel === 'meetcue') return mcBoxHTML(form);
  return '';
}
// Grey text that asks a question, with an example Tab puts in.
function makeHint(c) {
  const m = c.flags.make; if (!m) return '';
  const k = makeKind(m.kind, m.sub), ph = k.ph || MAKES[m.kind].ph, ex = k.ex || MAKES[m.kind].ex;
  return `${ph} e.g. ${ex}`;
}
function makeGivesHTML(form, c) {
  if (isQuickAddForm(form)) return '';
  const m = c.flags.make;
  if (!m || c.files.length || c.text.trim()) return '';
  const acts = { attach:'cmp-attach', sketch:'cmp-draw', meeting:'cmp-meeting', photo:'cmp-attach', sheet:'cmp-attach', paste:'make-paste', browse:m.kind === 'slides' ? 'slide-browse' : 'ui-browse' };
  return MAKES[m.kind].gives.map(([give, icon, label]) => `<button type="button" class="cmp-give" data-act="${acts[give]}" data-give="${give}">${ic(icon, 15)}<span>${esc(label)}</span></button>`).join('');
}
// Called by syncComposer each time the box changes.
function renderMake(form, c) {
  if (!chipsHere(form)) return;
  const key = form.dataset.comp, ta = $('.cmp-input', form);
  const set = (el, html) => { if (el && el.dataset.sig !== html) { el.dataset.sig = html; el.innerHTML = html; } if (el) el.hidden = !html; };
  set($(`#chips-${key}`, form), chipsInBar(form) ? makeChipsHTML(form, c) : '');
  set($(`#make-${key}`, form), makePanelHTML(form, c));
  set($(`#gives-${key}`, form), makeGivesHTML(form, c));
  form.classList.toggle('is-making', Boolean(c.flags.make));
  form.dataset.ph ||= ta.placeholder;
  const hint = makeHint(c) || form.dataset.ph, ph = typeof linesT === 'function' ? linesT(hint) : hint;
  if (ta.placeholder !== ph) { ta.placeholder = ph; ta.setAttribute('aria-label', ph); }
  if (isQuickAddForm(form) && typeof qsRefreshAddPanel === 'function') qsRefreshAddPanel(form);
  fitBar(form);
  barWatch?.observe(form);
}
// The bar is always one row (PE-519: "two lines are not acceptable"). When it does not all fit, it gives up room one step
// at a time, least useful first, and stops at the first step that fits (make.css):
//   no-keys       the ↵ on Send and the branch's arrow go
//   short-branch  a long branch name gives up letters from its start, only as many as it must, keeping its end
//                 (main and other short names stay whole)
//   icon-chips    the kinds keep only their pictures; the chosen one keeps its word too
//   icon-send     Send to AI is the round arrow, still with its own arrow for Save as note
//   fold-chips    the kinds go inside +; the chosen one stays in the bar
//   icon-branch   the branch is its sign only, its name in the tooltip and the menu
// Only the box's width and what is in the bar change the answer, so a key press that changes neither measures nothing.
const FIT_STEPS = ['no-keys', 'short-branch', 'icon-chips', 'icon-send', 'icon-branch'];
// The Orchestrator's bar has no branch; its agent name gives way instead (orchestrator.css, PE-649).
const ORCH_FIT_STEPS = ['short-agent', 'tight-agent', 'icon-agent'];
const barWatch = typeof ResizeObserver === 'function' ? new ResizeObserver(seen => seen.forEach(e => fitBar(e.target))) : null;
function fitBar(form) {
  const bar = $('.cmp-bar', form); if (!bar || !bar.clientWidth) return;
  const steps = form.dataset.on === 'orchestrator' ? ORCH_FIT_STEPS : FIT_STEPS;
  if (bar.dataset.optW !== String(bar.clientWidth) && typeof syncTaskOptionsForForm === 'function') {
    bar.dataset.optW = String(bar.clientWidth);
    steps.forEach(step => bar.classList.remove(step));
    syncTaskOptionsForForm(form, { fromFit:true });
    delete bar.dataset.fit;
  }
  const sig = `${bar.clientWidth}|${[...bar.querySelectorAll('[data-sig]')].map(el => `${el.hidden ? '' : el.dataset.sig}`).join('|')}`;
  if (bar.dataset.fit === sig) return;
  const rectOf = el => typeof pageRect === 'function' ? pageRect(el) : el.getBoundingClientRect();
  const edge = rectOf(bar).right - (parseFloat(getComputedStyle(bar).paddingRight) || 0) + .5;
  const over = () => Math.max(0, ...[...bar.children].map(el => rectOf(el).right - edge));
  const fits = () => over() === 0;
  // From short-branch on, a long name's start is cut by just what is missing; its min-width keeps seven letters.
  const head = $('.bb-head', bar), cut = steps.indexOf('short-branch');
  let n = 0;
  const use = k => {
    steps.forEach((step, i) => bar.classList.toggle(step, i < k));
    if (!head) return;
    head.style.maxWidth = '';
    const missing = k > cut ? over() : 0;
    if (missing) head.style.maxWidth = `${Math.max(0, head.scrollWidth - Math.ceil(missing))}px`;
  };
  for (use(0); n < steps.length && !fits(); ) use(++n);
  bar.dataset.fit = sig;
  if (typeof orchFitAgent === 'function') orchFitAgent(bar);
}
const barFolded = form => Boolean($('.cmp-bar', form)?.classList.contains('fold-chips'));
document.fonts?.ready.then(() => $$('.composer').forEach(form => { const bar = $('.cmp-bar', form); if (bar) delete bar.dataset.fit; fitBar(form); }));
const liveBox = key => $$('.composer').find(x => x.dataset.comp === key);
function redrawBox(key, { focus = true } = {}) {
  const form = liveBox(key); if (!form) return;
  syncComposer(form);
  if (focus) $('.cmp-input', form).focus();
}
function chooseMake(form, kind, sub, color) {
  const key = form.dataset.comp, c = makeBox(form);
  if (!makeOffered(kind)) return;
  if (kind === 'ui' && customUiTemplatesHere() && CUSTOM_UI_TPLS.error && !CUSTOM_UI_TPLS.promise) void loadCustomUiTemplates({ force:true });
  if (kind === 'slides' && customSlideTemplatesHere() && CUSTOM_SLIDE_TPLS.error && !CUSTOM_SLIDE_TPLS.promise) void loadCustomSlideTemplates({ force:true });
  const resolved = makeKind(kind, sub).id;
  const next = { kind, sub:resolved };
  if (hasPalettes(kind) && resolved !== 'auto') {
    const pal = makePalette(kind, resolved, color);
    if (pal) {
      next.color = pal.id;
      QS_CARD_COLOR[qsColorKey(kind, resolved)] = pal.id;
    }
  }
  c.flags.make = next;
  c.panel = null;
  if (typeof closeMenu === 'function') closeMenu();
  redrawBox(key);
  if (hasPalettes(kind)) liveBox(key)?.querySelector(`.cmp-kinds.is-${kind} .cmp-kind.on`)?.scrollIntoView?.({ block:'nearest', inline:'nearest' });
}
function clearMake(form) {
  if (!form) return;
  const c = makeBox(form);
  delete c.flags.make; c.panel = null;
  redrawBox(form.dataset.comp);
}
ACT['make-chip'] = el => {
  const form = makeFormOf(el); if (!form) return;
  const c = makeBox(form), kind = el.dataset.kind;
  if (c.flags.make?.kind === kind && !el.closest('.cmp-kinds')) clearMake(form); else chooseMake(form, kind);
};
ACT['make-kind'] = el => {
  const form = makeFormOf(el); if (!form) return;
  const c = makeBox(form);
  if (c.flags.make) chooseMake(form, c.flags.make.kind, el.dataset.sub, el.dataset.sub === c.flags.make.sub ? c.flags.make.color : '');
};
ACT['make-color'] = el => {
  const form = makeFormOf(el); if (!form) return;
  const c = makeBox(form);
  if (c.flags.make && hasPalettes(c.flags.make.kind) && c.flags.make.sub !== 'auto') chooseMake(form, c.flags.make.kind, c.flags.make.sub, el.dataset.color);
};
ACT['make-close'] = el => clearMake(makeFormOf(el));

// Quick Start + panel actions: pick template, switch card color dot, or open active tab.
ACT['qs-card-color'] = el => {
  const form = makeFormOf(el), kind = el.dataset.kind || el.closest('.qs-card')?.dataset.cardKind || 'ui', sub = el.dataset.sub, color = el.dataset.color;
  const pal = makePalette(kind, sub, color);
  if (!pal) return;
  QS_CARD_COLOR[qsColorKey(kind, sub)] = pal.id;
  const card = el.closest('.qs-card');
  if (card) {
    card.querySelectorAll('[data-act="qs-card-color"]').forEach(btn => {
      const on = btn.dataset.color === pal.id;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    const nameEl = card.querySelector('.qs-card-pal-name');
    if (nameEl) nameEl.textContent = pal.label;
    const thumb = card.querySelector('.qs-card-thumb');
    if (thumb) thumb.dataset.color = pal.id;
  }
  if (form) {
    const c = makeBox(form);
    if (c.flags.make?.kind === kind && c.flags.make.sub === sub) {
      c.flags.make = { kind, sub, color:pal.id };
      syncComposer(form);
    }
  }
};
ACT['qs-pick-make'] = el => {
  const form = makeFormOf(el); if (!form) return;
  const kind = el.dataset.kind, sub = el.dataset.sub;
  const c = makeBox(form);
  const color = hasPalettes(kind) && sub !== 'auto' ? qsCardColor(c, kind, sub) : '';
  const same = c.flags.make && c.flags.make.kind === kind && c.flags.make.sub === sub
    && (!hasPalettes(kind) || sub === 'auto' || !color || c.flags.make.color === color);
  if (same && el.classList.contains('qs-ai-pill')) clearMake(form);
  else if (!same) chooseMake(form, kind, sub, color);
  if (typeof qsSetAddOpen === 'function') qsSetAddOpen(false, { focus:true });
  else $('.cmp-input', form)?.focus();
};
ACT['qs-open-make-tab'] = el => {
  const tab = el.dataset.tab;
  if (typeof qsSetAddOpen === 'function') qsSetAddOpen(true, { tab, focus:false });
};
ACT['qs-mc-close'] = el => {
  const form = makeFormOf(el); if (!form) return;
  const c = makeBox(form);
  c.panel = null;
  if (typeof qsRefreshAddPanel === 'function') qsRefreshAddPanel(form, { force:true });
  else redrawBox(form.dataset.comp);
};
