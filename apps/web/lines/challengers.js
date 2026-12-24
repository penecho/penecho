// Challengers (challengers.js on the server): an independent second pair of eyes that checks a finished Work
// before delivery so the builder can self-fix without bothering the user. Supports 24 built-in Challengers across all 6 lifecycle
// stages, Auto-steps in, cross-family independent reviewer default, helpfulness feedback, and live dry-run preview.
const CHL = { list:null, sig:'', missing:0, canRun:true, loaded:false, error:'', at:0, promise:null, draft:null, busy:false, query:'', kind:'all', tryResult:null, trying:false, searchIds:null, searchQ:'', searchTimer:0, searchSeq:0 };
const CHL_MOST = 3;
const HELPER_STAGES = [
  ['idea', 'Idea'],
  ['plan', 'Plan'],
  ['make', 'Make'],
  ['check', 'Check'],
  ['finish', 'Finish'],
  ['changes', 'Changes'],
];
const HELPER_KINDS = [
  ['all', 'All'],
  ['code', 'App & code'],
  ['design', 'Design'],
  ['slides', 'Slides'],
  ['research', 'Research'],
  ['data', 'Data'],
  ['learn', 'Learning'],
  ['docs', 'Document'],
];
const HELPER_EDIT_KINDS = [
  ['any', 'Any work'],
  ['code', 'App & code'],
  ['design', 'Design'],
  ['slides', 'Slides'],
  ['research', 'Research'],
  ['data', 'Data'],
  ['learn', 'Learning'],
  ['docs', 'Document'],
];
function parseKitKeywords(input) {
  const raw = Array.isArray(input) ? input : String(input ?? '').split(/[,，、;；\r\n]+/);
  const out = [], seen = new Set();
  for (const part of raw) {
    const clean = String(part ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 30) break;
  }
  return out;
}
const formatKitKeywords = list => parseKitKeywords(list).join(', ');
function sameKitKeywords(a, b) {
  const left = parseKitKeywords(a), right = parseKitKeywords(b);
  return left.length === right.length && left.every((k, i) => k.toLowerCase() === right[i].toLowerCase());
}
function sameKitList(a, b) {
  const left = [...new Set((Array.isArray(a) ? a : ['any']).map(String))].sort();
  const right = [...new Set((Array.isArray(b) ? b : ['any']).map(String))].sort();
  return left.length === right.length && left.every((v, i) => v === right[i]);
}
function helperMatchesFilter(item, query, kind, serverIds = null) {
  if (kind && kind !== 'all') {
    const ks = Array.isArray(item.kinds) && item.kinds.length ? item.kinds : ['any'];
    if (!ks.includes('any') && !ks.includes(kind)) return false;
  }
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  if (serverIds && typeof serverIds.has === 'function' && serverIds.has(item.id)) return true;
  const hay = [item.name, item.applies, item.sub, item.brief || item.text || '', ...(item.keywords || [])].join(' ').toLowerCase();
  return hay.includes(q);
}
// Not on penecho.ai, where no agent runs.
const challengersHere = () => !(typeof HOSTED !== 'undefined' && HOSTED) && CHL.canRun;
const challengerById = id => (CHL.list || []).find(c => c.id === id) || null;
const boxChallengers = c => (Array.isArray(c?.flags?.challengers) ? c.flags.challengers.filter(x => x && x.id && x.name) : []);
const challengerNames = list => list.map(x => challengerById(x.id)?.name || x.name).join(', ');
// What a send carries for them: the server finds each by id, or by its name when it was made again since.
const challengersBody = list => (Array.isArray(list) && list.length ? { challengers:list.map(x => x.id || x.name).filter(Boolean) } : {});
function syncBoxChallengers() {
  if (!CHL.loaded || !S?.comp) return;
  let changed = false;
  for (const [key, c] of Object.entries(S.comp)) {
    const cur = boxChallengers(c);
    if (!cur.length) continue;
    const next = cur.map(x => { const live = challengerById(x.id); return live ? { id:live.id, name:live.name } : null; }).filter(Boolean);
    if (next.length !== cur.length || next.some((x, i) => x.name !== cur[i].name)) {
      if (next.length) c.flags.challengers = next; else delete c.flags.challengers;
      changed = true;
      const form = challengerForm(key);
      if (form && typeof syncComposer === 'function') syncComposer(form, { quiet:true });
    }
  }
  if (changed && typeof rememberBoxes === 'function') rememberBoxes();
}
function takeChallengers(answer) {
  CHL.list = Array.isArray(answer?.challengers) ? answer.challengers : [];
  CHL.sig = JSON.stringify(CHL.list);
  CHL.missing = Number(answer?.missing) || 0;
  CHL.canRun = answer?.canRun !== false;
  CHL.loaded = true; CHL.at = Date.now(); CHL.error = '';
  syncBoxChallengers();
}
function loadChallengers({ force = false, maxAge = 30000 } = {}) {
  if (!challengersHere()) return Promise.resolve([]);
  if (CHL.promise) return CHL.promise;
  if (!force && CHL.loaded && Date.now() - CHL.at < maxAge) return Promise.resolve(CHL.list);
  CHL.promise = api('/challengers').then(answer => { takeChallengers(answer); return CHL.list; }, error => {
    if (error.status === 404) CHL.canRun = false;
    CHL.error = error.message; CHL.at = Date.now();
    return CHL.list || [];
  }).finally(() => { CHL.promise = null; });
  return CHL.promise;
}

// ---------- In a box: the + menu and the chip ----------
const challengerForm = key => $$('.composer').find(x => x.dataset.comp === key) || null;
const challengerBoxOk = form => Boolean(form && challengersHere() && form.dataset.sharedNote !== '1' && form.dataset.on !== 'markup');
function challengerPlusItems(form, anchor) {
  if (!challengerBoxOk(form)) return [];
  void loadChallengers();
  const chosen = boxChallengers(comp(form.dataset.comp));
  return [{ sep:true }, { label:'Challenger', icon:'challenger', on:chosen.length > 0, fn:() => setTimeout(() => openChallengerMenu(anchor, form), 0) }];
}
async function openChallengerMenu(anchor, form) {
  const key = form?.dataset?.comp; if (!key) return;
  if (!CHL.loaded || CHL.error || CHL.promise || Date.now() - CHL.at >= 5000) await loadChallengers({ maxAge:5000 });
  const live = challengerForm(key) || form;
  if (!anchor?.isConnected) anchor = live.querySelector?.('.cmp-plus, [data-act="orch-attach"], [data-act="qs-plus"]') || live;
  if (!anchor?.isConnected || !challengersHere()) return;
  const chosen = boxChallengers(comp(key)), full = chosen.length >= CHL_MOST, list = CHL.list || [];
  openMenu(anchor, [
    ...(list.length ? [{ head:'Challenger on the finished Run' }] : []),
    ...list.map(x => { const on = chosen.some(y => y.id === x.id); return { label:x.name, on, disabled:!on && full, fn:() => toggleBoxChallenger(key, x) }; }),
    ...(typeof EMBED !== 'undefined' && EMBED ? [] : [...(list.length ? [{ sep:true }] : []), { label:'Manage challengers', icon:'gear', fn:() => openChallengers() }]),
  ], { className:'chl-menu' });
}
function setBoxChallengers(key, next) {
  const c = comp(key);
  if (next.length) c.flags.challengers = next; else delete c.flags.challengers;
  if (typeof rememberBoxes === 'function') rememberBoxes();
  const live = challengerForm(key);
  if (!live) return;
  syncComposer(live);
  if (typeof qsRefreshAddPanel === 'function' && live.closest?.('.qs-dock, #qsRoot') && $('#qsAdd')) qsRefreshAddPanel(live, { force:true });
  $('.cmp-input', live)?.focus({ preventScroll:true });
}
function toggleBoxChallenger(key, x) {
  const chosen = boxChallengers(comp(key)), on = chosen.some(y => y.id === x.id);
  setBoxChallengers(key, on ? chosen.filter(y => y.id !== x.id) : [...chosen, { id:x.id, name:x.name }].slice(0, CHL_MOST));
}
function challengerChipHTML(c) {
  const chosen = boxChallengers(c);
  if (!chosen.length || !challengersHere()) return '';
  return `<div class="cmp-chl"><button type="button" class="cmp-chl-open" data-act="chl-pick" title="Independent Challenger checks the Run when it is done">${ic('challenger', 14)}<strong>Challenger</strong><span>${esc(challengerNames(chosen))}</span></button><button type="button" class="icon-btn tiny" data-act="chl-clear" aria-label="Remove Challenger" title="Remove">${ic('x', 14)}</button></div>`;
}
const challengerFormOf = el => el?.closest?.('.composer') || el?.closest?.('.qs-dock')?.querySelector?.('.composer') || null;
ACT['chl-pick'] = el => { const form = challengerFormOf(el); if (form && !(typeof kitOpenTab === 'function' && kitOpenTab(form, 'challengers'))) openChallengerMenu(el, form); };
ACT['chl-clear'] = el => { const form = challengerFormOf(el); if (form) setBoxChallengers(form.dataset.comp, []); };

// ---------- On a Line ----------
function challengerTagHTML(s) {
  if (s.kind !== 'ask' || s.challenge?.role === 'brief' || !s.challengers?.length) return '';
  const inner = `${ic('challenger', 14)}<span>${esc(`Challenger · ${s.challengers.join(', ')}`)}</span>`;
  return challengersHere() && !(typeof EMBED !== 'undefined' && EMBED)
    ? `<button type="button" class="lp-make-tag lp-chl-tag" data-act="open-challenger" data-chl-name="${esc(s.challengers[0])}" title="Independent Challenger checks the Run when it is done">${inner}</button>`
    : `<span class="lp-make-tag lp-chl-tag is-still" title="Independent Challenger checks the Run when it is done">${inner}</span>`;
}
function challengeWorkLabel(l, s) {
  const workId = String(s?.challenge?.work || '').trim();
  const target = workId && l && typeof stationById === 'function' ? stationById(l, workId) : null;
  if (target?.label) return target.label;
  const m = /^(work|review)-(\d+)$/i.exec(workId);
  if (m) return `${m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()} ${m[2]}`;
  return 'this Run';
}
function challengerLinkHTML(name) {
  const clean = String(name || '').trim();
  if (!clean) return '';
  if (challengersHere() && !(typeof EMBED !== 'undefined' && EMBED)) {
    return `<button type="button" class="lp-chl-link" data-act="open-challenger" data-chl-name="${esc(clean)}" title="Open Challenger">${ic('challenger', 13)}<span data-no-i18n>${esc(clean)}</span>${ic('right', 11)}</button>`;
  }
  return `<span class="lp-chl-link is-still">${ic('challenger', 13)}<span data-no-i18n>${esc(clean)}</span></span>`;
}
function challengeAskPlainText(l, s) {
  if (s?.kind !== 'ask' || s.challenge?.role !== 'brief') return '';
  const work = challengeWorkLabel(l, s), names = (Array.isArray(s.challengers) ? s.challengers : []).filter(Boolean);
  if (!names.length) return `Sent ${work} to a Challenger to check for issues.`;
  const quoted = names.map(n => `"${n}"`);
  const who = quoted.length === 1 ? `Challenger ${quoted[0]}` : quoted.length === 2 ? `Challengers ${quoted[0]} and ${quoted[1]}` : `Challengers ${quoted.slice(0, -1).join(', ')}, and ${quoted.at(-1)}`;
  return `Sent ${work} to ${who} to check for issues.`;
}
function challengeAskHTML(l, s) {
  if (s?.kind !== 'ask' || s.challenge?.role !== 'brief') return '';
  const work = challengeWorkLabel(l, s), names = (Array.isArray(s.challengers) ? s.challengers : []).filter(Boolean);
  if (!names.length) return `<div class="lp-words lp-chl-ask"><span>${esc(`Sent ${work} to a Challenger to check for issues.`)}</span></div>`;
  const parts = names.map(challengerLinkHTML);
  const links = parts.length === 1 ? parts[0]
    : parts.length === 2 ? `${parts[0]}<span class="lp-chl-sep"> and </span>${parts[1]}`
    : `${parts.slice(0, -1).join('<span class="lp-chl-sep">, </span>')}<span class="lp-chl-sep">, and </span>${parts.at(-1)}`;
  return `<div class="lp-words lp-chl-ask"><span>${esc(`Sent ${work} to ${names.length === 1 ? 'Challenger' : 'Challengers'} `)}</span>${links}<span> to check for issues.</span></div>`;
}
ACT['open-challenger'] = async el => {
  const name = String(el.dataset.chlName || '').toLowerCase();
  const id = String(el.dataset.chlId || '');
  const list = await loadChallengers({ force:true });
  const hit = (id && (list || []).find(c => c.id === id)) || (list || []).find(c => c.name.toLowerCase() === name);
  openChallengers(hit?.id);
};
const challengerViaHTML = s => (s.challenge?.role === 'brief' ? `<span class="lp-kl-via lp-kl-chl">${esc(['Challenger', ...(s.challenge.names || [])].join(' · '))}</span>` : '');
function challengeBadge(s) {
  const verdict = s.challenge?.role === 'brief' ? String(s.challenge.verdict || '') : '';
  if (!verdict) return '';
  if (/^not\s+applicable/i.test(verdict)) return `<span class="lp-chl-badge is-na">${ic('check', 13)}<span>Not applicable</span></span>`;
  const clear = /^nothing/i.test(verdict) || /0\s+blocking/i.test(verdict);
  const words = /^nothing/i.test(verdict) ? 'Nothing to fix' : /^\d/.test(verdict) ? verdict : 'To fix';
  return `<span class="lp-chl-badge ${clear ? 'is-clear' : 'is-found'}">${ic(clear ? 'check' : 'challenger', 13)}<span>${esc(words)}</span></span>`;
}

// ---------- The page: stage-grouped list on the left, Challenger editor & live dry-run on the right ----------
const challengersPageUp = () => S.route?.view === 'challengers' && !S.quickStart && !S.newPage && !S.shelfPage && !(typeof window !== 'undefined' && window.PenEchoCanvasShell?.active);
const challengerSnapshot = sel => (sel
  ? {
      name:sel.name || '', brief:sel.brief || '', keywords:formatKitKeywords(sel.keywords),
      runBy:sel.runBy || '', stage:sel.stage || 'check', kinds:[...(sel.kinds || ['any'])],
      auto:sel.auto !== false, applies:sel.applies || '',
    }
  : { name:'', brief:'', keywords:'', runBy:'', stage:'check', kinds:['any'], auto:true, applies:'' });
function challengerDraft(sel) {
  const id = sel ? sel.id : 'new', snap = challengerSnapshot(sel);
  if (CHL.draft?.id !== id) { CHL.draft = { id, ...snap, base:snap }; return CHL.draft; }
  if (sel && CHL.draft.base && !challengerDirty(CHL.draft.base, CHL.draft) && challengerDirty(snap, CHL.draft.base)) {
    CHL.draft = { id, ...snap, base:snap };
  }
  return CHL.draft;
}
function refreshChallengersPage() {
  if (!challengersPageUp() || CHL.promise || CHL.busy || Date.now() - CHL.at < 6000) return;
  const before = CHL.sig;
  void loadChallengers({ force:true }).then(() => { if (CHL.sig !== before) challengersRepaint(); });
}
const challengerDirty = (sel, d) => (sel
  ? d.name.trim() !== sel.name || d.brief.trim() !== sel.brief
    || !sameKitKeywords(d.keywords, sel.keywords) || (d.runBy || '') !== (sel.runBy || '')
    || (d.stage || 'check') !== (sel.stage || 'check')
    || !sameKitList(d.kinds, sel.kinds)
    || Boolean(d.auto) !== (sel.auto !== false)
    || String(d.applies || '').trim() !== String(sel.applies || '').trim()
  : Boolean(d.name.trim() || d.brief.trim() || parseKitKeywords(d.keywords).length || String(d.applies || '').trim()));

function challengerGroupedRowsHTML(items, selectedId) {
  if (!items.length) return '<p class="chl-empty-filter">No Challengers match this filter.</p>';
  let html = '';
  for (const [stageId, stageLabel] of HELPER_STAGES) {
    const group = items.filter(c => (c.stage || 'check') === stageId);
    if (!group.length) continue;
    html += `<div class="chl-stage-group"><div class="chl-stage-head"><span>${esc(stageLabel)}</span><em>${group.length}</em></div>${group.map(c => challengerRowHTML(c, selectedId)).join('')}</div>`;
  }
  return html;
}
function challengersPageHTML(p, r) {
  const empty = (title, words, button = '') => `<div class="sch-page"><div class="sch-empty"><span class="sch-empty-ic">${ic('challenger', 20)}</span><h1>${title}</h1><p>${esc(words)}</p>${button}</div></div>`;
  if (!challengersHere()) return empty('Challengers', CHL.error || 'Challengers run in PenEcho on a computer.');
  if (!CHL.loaded && !CHL.promise && !CHL.error) void loadChallengers().then(challengersRepaint);
  if (!CHL.loaded && CHL.error) return empty('Challengers', CHL.error, '<button type="button" class="btn primary" data-act="chl-reload">Try again</button>');
  if (!CHL.loaded) return `<div class="sch-page"><div class="sch-loading" role="status"><span class="spin"></span><span>Loading challengers…</span></div></div>`;
  const all = CHL.list || [];
  const serverIds = CHL.searchQ === CHL.query.trim() ? CHL.searchIds : null;
  const filtered = all.filter(c => helperMatchesFilter(c, CHL.query, CHL.kind, serverIds));
  const making = r.challenger === 'new' || !all.length;
  const sel = making ? null : all.find(c => c.id === r.challenger) || filtered[0] || all[0];
  const want = sel ? sel.id : 'new';
  if (r.challenger !== want) { S.route = { ...S.route, challenger:want }; if (typeof syncHash === 'function') syncHash(true); }
  const back = CHL.missing || all.some(c => c.changed);
  const filters = `<div class="chl-filter-bar">
    <div class="chl-search-wrap">${ic('search', 14)}<input type="search" class="chl-search" id="chlSearch" value="${esc(CHL.query)}" placeholder="Search challengers…" aria-label="Search challengers" autocomplete="off"></div>
    <div class="chl-kind-pills" role="group" aria-label="Filter by kind of work">${HELPER_KINDS.map(([k, label]) => `<button type="button" class="chl-kind-pill${CHL.kind === k ? ' on' : ''}" data-act="chl-filter" data-kind="${k}" aria-pressed="${CHL.kind === k}">${esc(label)}</button>`).join('')}</div>
  </div>`;
  return `<div class="sch-wrap chl-wrap">
    <div class="sch-list-pane">
      ${filters}
      <div class="sch-list" role="list" aria-label="Challengers">${making ? `<div class="sch-row-wrap" role="listitem"><button type="button" class="sch-row on" aria-current="true"><span class="sch-row-main"><span class="sch-row-title is-auto">New challenger</span></span></button></div>` : ''}${challengerGroupedRowsHTML(filtered, sel?.id)}</div>
      ${back ? `<button type="button" class="link chl-restore" data-act="chl-restore">Restore PenEcho’s own</button>` : ''}
    </div>
    <div class="sch-detail" id="chlDetail">${challengerDetailHTML(sel, challengerDraft(sel))}</div>
  </div>`;
}
function challengerRowHTML(c, selected) {
  const line = helperLine('challengers', c), used = c.runs ? `Ran ${c.runs} · caught ${c.found || 0}` : line || (c.applies ? c.applies.slice(0, 48) : '');
  const badge = c.auto !== false ? '<span class="chl-row-auto">Auto</span>' : '';
  return `<div class="sch-row-wrap" role="listitem"><button type="button" class="sch-row${c.id === selected ? ' on' : ''}" data-act="chl-select" data-chl="${esc(c.id)}" aria-current="${c.id === selected ? 'true' : 'false'}" title="${esc(c.name)}"><span class="sch-row-main"><span class="sch-row-title">${esc(line ? linesT(c.name) : c.name)}</span>${used ? `<span class="sch-row-sub${used === line ? ' is-line' : ''}">${esc(used)}</span>` : ''}</span>${badge}</button></div>`;
}
function challengerDetailHTML(sel, d) {
  const presets = typeof runPresets === 'function' ? runPresets() : [], known = presets.some(x => x.id === d.runBy);
  const agents = `<option value=""${!d.runBy ? ' selected' : ''}>Auto (independent high-quality AI)</option><option value="same"${d.runBy === 'same' ? ' selected' : ''}>The Run’s own agent</option>${presets.map(x => `<option value="${esc(x.id)}"${x.id === d.runBy ? ' selected' : ''}>${esc(typeof presetTitle === 'function' ? presetTitle(x) : x.name)}</option>`).join('')}${d.runBy && d.runBy !== 'same' && !known ? `<option value="${esc(d.runBy)}" selected>${esc(sel?.runByName || d.runBy)}</option>` : ''}`;
  const proofPills = [];
  if (sel?.practice) proofPills.push(`<span class="sch-meta-pill is-proof">${ic('check', 13)}<span>${esc(sel.practice)}</span></span>`);
  if (sel?.runs) proofPills.push(`<span class="sch-meta-pill">${ic('challenger', 13)}<strong>Ran ${sel.runs}</strong> · caught ${sel.found || 0}${sel.helped ? ` · ${sel.helped} helpful` : ''}</span>`);
  const metaHTML = proofPills.length ? `<div class="sch-meta">${proofPills.join('')}</div>` : '';
  const tryRes = sel && CHL.tryResult?.id === sel.id ? CHL.tryResult : null;
  const tryBanner = tryRes ? `<div class="chl-try-result ${tryRes.applicable ? 'is-hit' : 'is-skip'}">
    <div class="chl-try-head"><strong>${tryRes.applicable ? 'Would step in' : 'Stays quiet'}</strong>${tryRes.line ? `<span>on “${esc(tryRes.line.title)}” (${esc(tryRes.playbook)})</span>` : ''}<button type="button" class="icon-btn tiny" data-act="chl-try-close" aria-label="Close preview">${ic('x', 13)}</button></div>
    <p>${esc(tryRes.summary)}</p>
  </div>` : '';
  const curProj = typeof project === 'function' ? project() : null;
  const tryBtn = sel ? `<button type="button" class="btn" data-act="chl-try" data-chl="${esc(sel.id)}"${CHL.trying ? ' disabled' : ''} title="Preview whether this Challenger would step in on your latest Task">${ic('play', 13)}<span>${CHL.trying ? 'Checking…' : (curProj ? `Try on ${curProj.name}` : 'Try dry-run')}</span></button>` : '';
  const stageOpts = HELPER_STAGES.map(([id, label]) => `<option value="${id}"${d.stage === id ? ' selected' : ''}>${esc(label)}</option>`).join('');
  const kindChips = HELPER_EDIT_KINDS.map(([k, label]) => {
    const on = (d.kinds || ['any']).includes(k);
    return `<button type="button" class="chl-edit-kind${on ? ' on' : ''}" data-act="chl-kind" data-kind="${k}" aria-pressed="${on}">${esc(label)}</button>`;
  }).join('');
  const exampleHTML = sel?.example ? `<div class="chl-example"><strong>Real catch example</strong><span>${esc(sel.example)}</span></div>` : '';
  return `<form class="sch-detail-inner chl-form" id="chlForm" data-chl="${esc(sel?.id || '')}" novalidate>
    ${typeof kitHowHTML === 'function' ? kitHowHTML('challengers') : ''}
    <p class="chl-review-distinction">Challengers are reusable independent checks attached to a request or workflow step. Reviewer is the agent used by the manual Review action on a finished Run, not an auto-review setting.</p>
    <div class="sch-head">
      <div class="sch-title-area"><input class="chl-name" id="chlName" type="text" maxlength="60" value="${esc(d.name)}" placeholder="Name" aria-label="Name" autocomplete="off"></div>
      <div class="sch-acts"><button type="submit" class="btn primary" id="chlSave"${challengerDirty(sel, d) ? '' : ' disabled'}>${sel ? 'Save' : 'Create'}</button>${tryBtn}<button type="button" class="btn" data-act="kit-ask" data-kit="challengers"${sel ? ` data-id="${esc(sel.id)}"` : ''}>${ic('spark', 14)}<span>Ask AI</span></button>${sel ? `<button type="button" class="btn sch-danger-text" data-act="chl-remove" data-chl="${esc(sel.id)}">Remove</button>` : ''}</div>
    </div>
    ${metaHTML}
    ${tryBanner}
    <section class="sch-card">
      <div class="sch-sheet-row"><span class="sch-sheet-label" id="chlAutoLabel">Auto-steps in under Autopilot<small class="chl-row-help">Autopilot equips this Challenger automatically when work matches its stage and kind.</small></span><button type="button" class="sch-switch" id="chlAuto" role="switch" aria-checked="${Boolean(d.auto)}" aria-labelledby="chlAutoLabel" data-act="chl-auto"></button></div>
      <div class="sch-sheet-row chl-meta-row"><label for="chlStage">Lifecycle stage</label><select id="chlStage">${stageOpts}</select></div>
      <div class="chl-kinds-block"><span class="sch-card-label">Kinds of work</span><div class="chl-edit-kinds" role="group" aria-label="Kinds of work">${kindChips}</div></div>
      <div class="chl-applies-block"><label class="sch-card-label" for="chlApplies">Applies when</label><input class="chl-kw-input chl-applies-in" id="chlApplies" type="text" maxlength="260" value="${esc(d.applies || '')}" placeholder="e.g. Any UI, webpage, modal, or CSS change" autocomplete="off"></div>
    </section>
    <section class="sch-card">
      <header class="sch-card-head"><label class="sch-card-label" for="chlBrief">What it checks</label></header>
      <textarea class="chl-brief" id="chlBrief" aria-required="true" placeholder="What should this Challenger look for in the finished work?">${esc(d.brief)}</textarea>
      ${exampleHTML}
    </section>
    <section class="sch-card"><div class="sch-sheet-row"><label for="chlRunBy">Run by<small class="chl-row-help">Auto picks an independent high-quality AI from a different model family than the builder.</small></label><select id="chlRunBy">${agents}</select></div></section>
    <section class="sch-card">
      <header class="sch-card-head"><label class="sch-card-label" for="chlKeywords">Suggest on keywords</label><span class="chl-kw-opt">Optional</span></header>
      <input class="chl-kw-input" id="chlKeywords" type="text" maxlength="600" value="${esc(d.keywords || '')}" placeholder="e.g. bug, crash, 报错, 崩溃" autocomplete="off">
      <p class="chl-kw-hint">Comma-separated words that suggest this Challenger while typing.</p>
    </section>
    <p class="command-error" id="chlError" role="alert" hidden></p>
  </form>`;
}
function challengersRepaint() {
  if (!challengersPageUp() || typeof render !== 'function') return;
  const pane = $('.chl-wrap .sch-list-pane'), top = pane?.scrollTop || 0, active = document.activeElement?.id || '', caret = active && document.activeElement.selectionStart;
  render();
  const next = $('.chl-wrap .sch-list-pane'); if (next) next.scrollTop = top;
  const field = active && /^chl/.test(active) ? document.getElementById(active) : null;
  if (field) { field.focus({ preventScroll:true }); if (typeof caret === 'number' && field.setSelectionRange) field.setSelectionRange(caret, caret); }
}
function openChallengers(id) {
  if (typeof closeMenu === 'function') closeMenu();
  const route = { view:'challengers', ...(id ? { challenger:id } : {}) };
  void loadChallengers({ force:true }).then(challengersRepaint);
  if (challengersPageUp()) { S.route = route; if (typeof syncHash === 'function') syncHash(true); render(); return; }
  go(route);
}
function challengerLeave(then) {
  const d = CHL.draft, sel = d && d.id !== 'new' ? challengerById(d.id) : null;
  if (!d || !challengerDirty(sel, d) || (d.id !== 'new' && !sel)) { CHL.draft = null; then(); return; }
  challengerConfirm({ title:'Leave without saving?', words:'What you changed here is not saved yet.', go:'Leave', danger:false, run:async () => { CHL.draft = null; then(); } });
}
function challengerConfirm({ title, name = '', words, go:label, danger = true, run }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'line-command-dialog sch-confirm';
  dialog.setAttribute('aria-labelledby', 'chlAskTitle');
  dialog.innerHTML = `<form><h2 id="chlAskTitle">${esc(title)}</h2>${name ? `<p><strong>${esc(name)}</strong></p>` : ''}<p>${esc(words)}</p><p class="command-error" role="alert" hidden></p><footer><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn ${danger ? 'danger' : 'primary'}">${esc(label)}</button></footer></form>`;
  document.body.append(dialog);
  const form = $('form', dialog), error = $('.command-error', dialog);
  dialog.addEventListener('close', () => dialog.remove());
  $('[data-cancel]', dialog).onclick = () => dialog.close();
  form.onsubmit = async e => {
    e.preventDefault();
    const buttons = $$('button', dialog);
    buttons.forEach(b => { b.disabled = true; });
    try { await run(); dialog.close(); }
    catch (failure) { buttons.forEach(b => { b.disabled = false; }); error.hidden = false; error.textContent = failure.message; }
  };
  dialog.showModal();
}
async function saveChallenger(form) {
  const d = CHL.draft, error = $('#chlError', form), id = form.dataset.chl || '';
  if (!d || CHL.busy) return;
  const say = text => { if (error) { error.hidden = !text; error.textContent = text || ''; } };
  say('');
  if (!d.name.trim()) { say('Give this Challenger a name.'); $('#chlName', form)?.focus(); return; }
  if (!d.brief.trim()) { say('Say what this Challenger checks.'); $('#chlBrief', form)?.focus(); return; }
  CHL.busy = true;
  const save = $('#chlSave', form); if (save) save.disabled = true;
  try {
    const answer = await api(id ? `/challengers/${encodeURIComponent(id)}` : '/challengers', {
      method:id ? 'PATCH' : 'POST',
      body:{
        name:d.name.trim(), brief:d.brief.trim(), keywords:parseKitKeywords(d.keywords),
        runBy:d.runBy || '', stage:d.stage || 'check', kinds:d.kinds?.length ? d.kinds : ['any'],
        auto:Boolean(d.auto), applies:String(d.applies || '').trim(),
      },
    });
    takeChallengers(answer);
    CHL.draft = null;
    S.route = { view:'challengers', challenger:answer?.challenger?.id || id };
    if (typeof syncHash === 'function') syncHash(true);
    render();
  } catch (failure) {
    say(failure.message);
    if (save) save.disabled = false;
  } finally { CHL.busy = false; }
}
ACT['open-challengers'] = () => openChallengers(S.route?.view === 'challengers' ? S.route.challenger : undefined);
ACT['new-challenger'] = () => challengerLeave(() => openChallengers('new'));
ACT['chl-reload'] = () => { CHL.error = ''; void loadChallengers({ force:true }).then(challengersRepaint); render(); };
ACT['chl-select'] = el => { if (el.dataset.chl !== S.route?.challenger) challengerLeave(() => { CHL.tryResult = null; openChallengers(el.dataset.chl); }); };
ACT['chl-filter'] = el => { CHL.kind = el.dataset.kind || 'all'; challengersRepaint(); };
ACT['chl-auto'] = el => {
  const form = el.closest('#chlForm'), d = CHL.draft; if (!form || !d) return;
  d.auto = !d.auto;
  el.setAttribute('aria-checked', String(d.auto));
  const save = $('#chlSave', form), sel = form.dataset.chl ? challengerById(form.dataset.chl) : null;
  if (save) save.disabled = !challengerDirty(sel, d);
};
ACT['chl-kind'] = el => {
  const form = el.closest('#chlForm'), d = CHL.draft, k = el.dataset.kind; if (!form || !d || !k) return;
  let next = [...(d.kinds || ['any'])];
  if (k === 'any') next = ['any'];
  else {
    next = next.filter(x => x !== 'any');
    next = next.includes(k) ? next.filter(x => x !== k) : [...next, k];
    if (!next.length) next = ['any'];
  }
  d.kinds = next;
  const save = $('#chlSave', form), sel = form.dataset.chl ? challengerById(form.dataset.chl) : null;
  if (save) save.disabled = !challengerDirty(sel, d);
  challengersRepaint();
};
ACT['chl-try'] = async el => {
  const id = el.dataset.chl; if (!id || CHL.trying) return;
  CHL.trying = true;
  challengersRepaint();
  try {
    const p = typeof project === 'function' ? project() : null;
    const res = await api(`/challengers/${encodeURIComponent(id)}/try`, { method:'POST', body:{ projectId:p?.id || '' } });
    CHL.tryResult = { id, ...res };
  } catch (err) {
    if (typeof toast === 'function') toast(err.message);
  } finally {
    CHL.trying = false;
    challengersRepaint();
  }
};
ACT['chl-try-close'] = () => { CHL.tryResult = null; challengersRepaint(); };
ACT['chl-remove'] = el => {
  const c = challengerById(el.dataset.chl); if (!c) return;
  challengerConfirm({ title:'Remove this Challenger?', name:c.name, words:c.builtIn ? 'It is one of PenEcho’s own, so it can be restored later.' : 'What it checks is removed with it.', go:'Remove', run:async () => {
    takeChallengers(await api(`/challengers/${encodeURIComponent(c.id)}`, { method:'DELETE' }));
    CHL.draft = null;
    if (challengersPageUp()) { S.route = { view:'challengers' }; render(); }
  } });
};
ACT['chl-restore'] = () => challengerConfirm({ title:'Restore PenEcho’s own Challengers?', words:'The ones you removed come back, and the ones you changed say what they said at first. Your own are left as they are.', go:'Restore', danger:false, run:async () => {
  takeChallengers(await api('/challengers/restore', { method:'POST', body:{} }));
  CHL.draft = null;
  if (challengersPageUp()) render();
} });
function scheduleChallengerSearch(query) {
  clearTimeout(CHL.searchTimer);
  const q = String(query || '').trim();
  if (!q || q.length < 2 || typeof api !== 'function' || (typeof HOSTED !== 'undefined' && HOSTED)) {
    CHL.searchIds = null; CHL.searchQ = '';
    return;
  }
  const seq = ++CHL.searchSeq;
  CHL.searchTimer = setTimeout(async () => {
    try {
      const res = await api(`/helpers/search?${new URLSearchParams({ q, type:'challenger' })}`);
      if (seq !== CHL.searchSeq || CHL.query.trim() !== q) return;
      if (res?.available && Array.isArray(res.challengers)) {
        CHL.searchIds = new Set(res.challengers.map(x => (typeof x === 'string' ? x : x?.id)).filter(Boolean));
        CHL.searchQ = q;
        challengersRepaint();
      }
    } catch { /* Instant client filter stays active. */ }
  }, 140);
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  const onChlField = e => {
    if (e.target?.id === 'chlSearch') { CHL.query = e.target.value; scheduleChallengerSearch(CHL.query); challengersRepaint(); return; }
    const form = e.target?.closest?.('#chlForm'), d = CHL.draft; if (!form || !d) return;
    if (e.target.id === 'chlName') d.name = e.target.value;
    else if (e.target.id === 'chlBrief') d.brief = e.target.value;
    else if (e.target.id === 'chlKeywords') d.keywords = e.target.value;
    else if (e.target.id === 'chlRunBy') d.runBy = e.target.value;
    else if (e.target.id === 'chlStage') d.stage = e.target.value;
    else if (e.target.id === 'chlApplies') d.applies = e.target.value;
    const save = $('#chlSave', form), sel = form.dataset.chl ? challengerById(form.dataset.chl) : null;
    if (save) save.disabled = !challengerDirty(sel, d);
    const error = $('#chlError', form); if (error) error.hidden = true;
  };
  document.addEventListener('input', onChlField);
  document.addEventListener('change', onChlField);
  document.addEventListener('submit', e => {
    const form = e.target?.closest?.('#chlForm'); if (!form) return;
    e.preventDefault();
    void saveChallenger(form);
  });
}
