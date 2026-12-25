// Painting the sidebar only where something changed.
function railLineSig(p, l) {
  if (!l) return '';
  let stSig = '';
  if (Array.isArray(l.stations) && l.stations.length) {
    let rev = 0, rv = 0, act = 0, wait = 0, err = 0, off = 0, uns = 0;
    for (const s of l.stations) {
      if (!s) continue;
      if (s.reviewed) rev++;
      if (s.reviewing) rv++;
      if (s.unsent) uns++;
      if (s.state === 'active') act++;
      else if (s.state === 'wait') wait++;
      else if (s.state === 'error') err++;
      else if (s.state === 'off') off++;
    }
    stSig = `${l.stations.length}:${rev}:${rv}:${act}:${wait}:${err}:${off}:${uns}`;
  }
  const shown = Array.isArray(l.stations) && typeof shownState === 'function' ? shownState(l) : (l.shown || '');
  const canRev = Array.isArray(l.stations) && typeof canMarkReviewed === 'function' ? (canMarkReviewed(l) ? 1 : 0) : (l.canReviewLine ? 1 : 0);
  const canUnrev = Array.isArray(l.stations) && typeof canMarkUnreviewed === 'function' ? (canMarkUnreviewed(l) ? 1 : 0) : (l.canUnreviewLine ? 1 : 0);
  const look = p && Array.isArray(l.stations) && typeof needsLook === 'function' ? (needsLook(p, l) ? 1 : 0) : '';
  const qLen = Array.isArray(l.questions) ? l.questions.length : (l.questions || 0);
  return `${l.id}|${l.title || ''}|${l.status || ''}|${shown}|${canRev}|${canUnrev}|${look}|${l.todo ? 1 : 0}|${l.landed ? 1 : 0}|${qLen}|${stSig}|${l.running ? 1 : 0}|${l.asking ? 1 : 0}|${l.pinned ? 1 : 0}|${l.closed ? 1 : 0}|${l.archived ? 1 : 0}|${l.readRevision || ''}|${l.size || 0}|${l.cost?.usd ?? ''}|${l.orchestratorRef || ''}|${l.orchestratedBy || ''}|${l.schedule?.id || ''}:${l.schedule?.run || ''}`;
}
const railRowCache = new WeakMap();
let railRowVersion = 0;
function railRowsVersion(src, live) {
  const key = src.lines || src.backlog;
  if (!key) return 0;
  const cached = railRowCache.get(key);
  // The open task and outstanding optimistic writes can change without replacing an array.
  const saving = live && typeof savingLines === 'function' ? savingLines(src.id) : null;
  const open = live && S.route?.view === 'line' ? S.route.line : null;
  if (cached && cached.lines === src.lines && cached.backlog === src.backlog &&
      cached.length === src.lines?.length && cached.backlogLength === src.backlog?.length &&
      !saving?.size && !cached.saving) {
    const row = open && cached.rows.get(open);
    if (!row || railLineSig(src, row.line) === row.sig) return cached.version;
  }
  const rows = new Map();
  for (const list of [src.lines, src.backlog]) for (const line of list || []) {
    if (line) rows.set(line.id, { line, sig:railLineSig(src, line) });
  }
  const version = ++railRowVersion;
  railRowCache.set(key, { lines:src.lines, backlog:src.backlog, length:src.lines?.length,
    backlogLength:src.backlog?.length, saving:Boolean(saving?.size), rows, version });
  return version;
}
function railSignature() {
  const curProj = project();
  const canvasShell = typeof window !== 'undefined' && window.PenEchoCanvasShell?.active
    ? `${window.PenEchoCanvasShell.activeProject || ''}:${window.PenEchoCanvasShell.activeLine || ''}` : '';
  const embedInfo = typeof EMBED !== 'undefined' && EMBED?.rail ? `${EMBED.project || ''}:${EMBED.line || ''}` : '';
  const hostedShared = typeof HOSTED !== 'undefined' && HOSTED?.sharedList ? HOSTED.sharedList.map(x => `${x.token}:${x.name}`).join(',') : '';
  const cloudSigned = Boolean(S.cloudAccount?.signedIn);
  const cloudAwayIds = cloudSigned && typeof cloudAway === 'function' ? cloudAway().map(c => `${c.key}:${c.name}`).join(',') : '';
  const sch = S.railSchedules ? `${S.railSchedules.count || 0}:${S.railSchedules.running || 0}:${S.railSchedules.needs || 0}` : '';
  const projs = (S.projects || []).map(p => {
    const live = p.id === S.cur && curProj && !S.newPage && !S.quickStart && !S.shelfPage ? curProj : null;
    const src = live || p;
    const rows = railRowsVersion(src, live);
    const delCount = live?.deleted?.lines?.length || 0;
    const archCount = typeof archivesFor === 'function' ? archivesFor(p.id).length : 0;
    const mode = railLineMode(p.id) || '';
    const open = railIsOpen(p) ? 1 : 0;
    return `${p.id}|${p.name || ''}|${p.color || ''}|${p.pinned ? 1 : 0}|${p.archived ? 1 : 0}|${p.missing ? 1 : 0}|${p.myCanvases ? 1 : 0}|${p.quickLines ? 1 : 0}|${p.lastOpenedAt || 0}|${p.cloudSyncedAt || 0}|${p.cloudNotice?.message || ''}|${open}|${mode}|${delCount}|${archCount}|${rows}`;
  });
  const schOpenSig = [...railScheduleOpen].sort().join(',');
  const zh = typeof linesIsZh === 'function' && linesIsZh() ? 1 : 0;
  const showCost = typeof PENECHO_SHOW_COST !== 'undefined' && PENECHO_SHOW_COST ? 1 : 0;
  return JSON.stringify([
    S.cur || '', S.railTo || '', Boolean(S.newPage), Boolean(S.quickStart), String(S.shelfPage || ''),
    // Ordinary project tabs all light the same sidebar entry.
    ['home', 'code-map', 'topics', 'docs', 'files', 'canvases', 'stats', 'orchestrator'].includes(S.route?.view) ? 'home' : S.route?.view || '',
    S.route?.line || '', Boolean(S.railOpen),
    typeof underPage === 'function' ? underPage() : true,
    canvasShell, embedInfo, hostedShared, cloudSigned, cloudAwayIds, sch,
    zh, showCost,
    S.railMetaVer, schOpenSig,
    projs,
  ]);
}
// Switching projects changes which summary is live, but doesn't change how its
// unchanged rows group and sort. Keep the pick with the validated row version.
function railRenderPick(p) {
  const live = p.id === S.cur && !S.newPage && !S.quickStart && !S.shelfPage ? project() : null;
  const src = live || p, rows = railRowCache.get(src.lines || src.backlog);
  if (!rows || rows.saving || S.route?.view === 'line' || EMBED?.rail ||
      window.PenEchoCanvasShell?.active || (typeof archivesFor === 'function' && archivesFor(p.id).length)) return railPick(p);
  const context = project(p.id), mode = railLineMode(p.id), cached = rows.pick;
  if (cached && cached.src === src && cached.context === context && cached.live === live &&
      cached.landed === context?.landed && cached.deleted === context?.deleted?.lines &&
      cached.ambiguous === src.ambiguousOrchestratorRefs && cached.mode === mode &&
      cached.meta === S.railMetaVer) return cached.value;
  const value = railPick(p);
  rows.pick = { src, context, live, landed:context?.landed, deleted:context?.deleted?.lines,
    ambiguous:src.ambiguousOrchestratorRefs, mode, meta:S.railMetaVer, value };
  return value;
}
function renderRail() {
  // The sidebar kept from the last page stays as it is until this page has the projects to draw it with (railFromList).
  if (railPictureOnly) return;
  // The foot is the account, with the gear for Settings beside it.
  let footChanged = false;
  const acct = $('#railAccount'), acctNext = (typeof railAccountHTML === 'function' ? railAccountHTML() : '') + railSettingsHTML();
  if (acct && acct.dataset.h !== acctNext) { acct.innerHTML = acctNext; acct.dataset.h = acctNext; footChanged = true; }
  if (typeof railUpdateRender === 'function') railUpdateRender();   // A newer PenEcho, above the foot (desktop-update.js)
  const mine = $('#railMine'), mineNext = (typeof railMineHTML === 'function' ? railMineHTML() : '') + (typeof BotsPage !== 'undefined' ? BotsPage.rail() : '');
  if (mine && mine.dataset.h !== mineNext) {
    // Bots shown in the sidebar scroll in their own box: keep its place and the open bot in view across redraws.
    const pinsTop = mine.querySelector('.bt-rail-pins')?.scrollTop || 0;
    mine.innerHTML = mineNext; mine.dataset.h = mineNext; footChanged = true;
    const pins = mine.querySelector('.bt-rail-pins');
    if (pins) { pins.scrollTop = pinsTop; pins.querySelector('.rail-row.on')?.scrollIntoView?.({ block:'nearest' }); }
  }
  // Workflows and Helpers lead the scrolling list, so they scroll away with it; My Canvases and New stay on top.
  const host = $('#railList'); if (!host) return;
  let kit = $('#railKit');
  if (!kit) { kit = document.createElement('div'); kit.id = 'railKit'; host.prepend(kit); }
  const kitNext = typeof railKitRowsHTML === 'function' ? railKitRowsHTML() : '';
  if (kit.dataset.h !== kitNext) { kit.innerHTML = kitNext; kit.dataset.h = kitNext; footChanged = true; }
  // A poll may update the data during a gesture, but must not replace the row being held.
  if (railProjectGesture) return;
  // Skip detached DOM build & morph entirely when the rail inputs are unchanged.
  const sig = railSignature();
  if (host === lastRailHost && sig === lastRailSig && (host.children.length > 1 || !(S.projects || []).length)) {
    if (footChanged) keepRailSoon();
    return;
  }
  // The list is put together apart and written only when it differs from what is shown. Written again every few seconds it
  // flickered, lost the pointer's place and made a click miss.
  const { pinned, recent } = railGroups(), draft = document.createElement('div');
  const projects = [...pinned, ...recent], picks = new Map(projects.map(p => [p.id, railRenderPick(p)]));
  const projectsBody = pinned.map((p, i) => railItem(p, i, picks.get(p.id))).join('') + (pinned.length && recent.length ? '<hr>' : '') + recent.map((p, i) => railItem(p, pinned.length + i, picks.get(p.id))).join('');
  draft.innerHTML = railPinned(projects, picks) + railProjectsSectionHTML(projectsBody);
  if (typeof quickLinesRail === 'function') quickLinesRail(draft);   // Quick Tasks: standalone Tasks above Projects (quick-line.js)
  if (typeof cloudRail === 'function') cloudRail(draft);   // Cloud: a mark on projects kept there, and the ones that are only there (cloud.js)
  if (typeof railMeetcueHTML === 'function') {
    const mc = railMeetcueHTML();
    if (mc) draft.insertAdjacentHTML('beforeend', `<div class="rail-meetcue-sec" data-rail-key="meetcue-sec"><hr>${mc}</div>`);
  }
  if (typeof linesTranslateTree === 'function' && typeof linesIsZh === 'function' && linesIsZh()) linesTranslateTree(draft);
  draft.prepend(kit.cloneNode(true));
  lastRailHost = host;
  lastRailSig = sig;
  preserveRailStickyState(host, draft);
  bindRailStickyHeaders(host);
  if (host.innerHTML === draft.innerHTML) { syncRailStickyHeaders(host); if (footChanged) keepRailSoon(); return; }
  // Only the rows that changed are written, so the row under the pointer or holding the focus stays where it is.
  const top = host.scrollTop, focused = document.activeElement;
  railMorphChildren(host, draft);
  if (host.contains(focused) && document.activeElement !== focused) focused.focus({ preventScroll:true });
  host.scrollTop = top;
  syncRailStickyHeaders(host);
  if (RailLineCard.row && !RailLineCard.row.isConnected) railLineCardHide();
  keepRailSoon();
}
// Keep keyed controls even when a sibling appears, disappears, or changes position.
function railKey(n) {
  if (n.nodeType !== 1) return '';
  const { railKey:key, project, act, p, line } = n.dataset, id = key || project || n.id;
  return id || act ? JSON.stringify([id, act, p, line]) : '';
}
function railMorphChildren(from, to) {
  const old = [...from.childNodes], keyed = new Map(), kept = new Set();
  for (const node of old) {
    const key = railKey(node);
    if (key) keyed.set(key, node);
  }
  let before = from.firstChild;
  for (const next of [...to.childNodes]) {
    const key = railKey(next), current = key ? keyed.get(key) : before && !railKey(before) ? before : null;
    if (!current || current.nodeType !== next.nodeType || current.nodeName !== next.nodeName) {
      from.insertBefore(next, before);
      continue;
    }
    if (current !== before) from.insertBefore(current, before);
    railMorph(current, next);
    kept.add(current);
    before = current.nextSibling;
  }
  for (const node of old) if (!kept.has(node)) node.remove();
}
function railMorph(from, to) {
  if (from.isEqualNode(to)) return;
  if (from.nodeType !== 1) { from.nodeValue = to.nodeValue; return; }
  for (const { name } of [...from.attributes]) if (!to.hasAttribute(name)) from.removeAttribute(name);
  for (const { name, value } of [...to.attributes]) if (from.getAttribute(name) !== value) from.setAttribute(name, value);
  railMorphChildren(from, to);
}
