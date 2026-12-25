// From one project to another.
// ---------- Switching projects ----------
const SW = { i:0, list:[] };
function statusLine(s) {
  const n = summaryNeeds(s), w = summaryWorking(s), bits = [];
  if (s.missing) return 'Folder not found';
  if (n) bits.push(`${n} need${n === 1 ? 's' : ''} you`);
  if (w) bits.push(`${w} working`);
  if (!bits.length) { if (s.pictures) bits.push(`${s.pictures} ${s.pictures === 1 ? 'picture' : 'pictures'}`); if (s.notes) bits.push(`${s.notes} ${s.notes === 1 ? 'note' : 'notes'}`); if (s.landed?.length) bits.push(`${s.landed.length} landed`); if (!bits.length) bits.push('Empty'); }
  return bits.join(' · ');
}
function switcherGroups() {
  const shelf = S.projects.filter(p => p.archived), all = S.projects.filter(p => !p.archived);
  const need = all.filter(p => summaryNeeds(p)), work = all.filter(p => !summaryNeeds(p) && summaryWorking(p));
  const used = new Set([...need, ...work].map(p => p.id));
  const pinned = all.filter(p => p.pinned && !used.has(p.id)); pinned.forEach(p => used.add(p.id));
  const recent = S.tabs.map(summaryOf).filter(p => p && !used.has(p.id)); recent.forEach(p => used.add(p.id));
  const rest = all.filter(p => !used.has(p.id)).sort((a, b) => a.name.localeCompare(b.name));
  const cloud = !(typeof HOSTED !== 'undefined' && HOSTED) && typeof cloudAway === 'function' ? cloudAway().map(c => ({ ...c, id:'', color:cloudColor(c.key), cloudOnly:true })) : [];
  return [{ title:'Needs you', items:need }, { title:'Working', items:work }, { title:'Pinned', items:pinned }, { title:'Recent', items:recent }, { title:'All projects', items:rest }, { title:'In PenEcho Cloud', items:cloud }, { title:'Archived', items:shelf }].filter(g => g.items.length);
}
function renderSwitcher() {
  const host = $('#switcher'); if (!host || host.hidden) return;
  const hadFocus = host.contains(document.activeElement), groups = switcherGroups();
  SW.list = groups.flatMap(g => g.items);
  SW.i = clamp(SW.i, 0, Math.max(0, SW.list.length - 1));
  let n = -1;
  $('#swList').innerHTML = groups.map(g => `${g.title ? `<div class="sw-group">${g.title}</div>` : ''}${g.items.map(p => { n++;
    if (p.cloudOnly) {
      const sub = p.cloudMade ? 'Cloud-only · Open on penecho.ai' : 'PenEcho Cloud · Open on penecho.ai';
      return `<div class="sw-row ${n === SW.i ? 'on' : ''}" data-i="${n}" role="option" aria-selected="${n === SW.i}">
      <button type="button" class="sw-open" data-act="open-cloud-project" data-key="${esc(p.key)}" title="${esc(p.name)} · Open on penecho.ai">${glyph(p, 28)}<span class="sw-text"><strong>${esc(p.name)}</strong><span>${esc(sub)}</span></span>${ic('cloud', 15)}</button>
    </div>`;
    }
    return `<div class="sw-row ${n === SW.i ? 'on' : ''}" data-i="${n}" role="option" aria-selected="${n === SW.i}">
      <button type="button" class="sw-open" data-act="sw-open" data-p="${esc(p.id)}">${glyph(p, 28)}<span class="sw-text"><strong>${esc(p.name)}</strong><span>${esc(statusLine(p))}</span></span>${tabStatus(p)}</button>
      ${p.myCanvases || p.quickLines ? '' : `<button type="button" class="icon-btn tiny sw-star ${p.pinned ? 'pinned' : ''}" data-act="sw-pin" data-p="${esc(p.id)}" aria-label="${p.pinned ? 'Unpin' : 'Pin'} ${esc(p.name)}" aria-pressed="${!!p.pinned}">${ic('star', 16)}</button>`}
    </div>`; }).join('')}`).join('') || '<p class="empty-line">No projects yet.</p>';
  const cur = SW.list[SW.i];
  $('#swPreview').innerHTML = cur ? previewHTML(cur) : '';
  $('#swList .on')?.scrollIntoView({ block:'nearest' });
  if (hadFocus) $('#swList .sw-row.on .sw-open')?.focus();
}
function previewHTML(p) {
  if (p.cloudOnly) {
    const facts = [Number.isFinite(p.lines) && p.lines !== null ? `${p.lines} task${p.lines === 1 ? '' : 's'}` : '', p.sizeBytes ? cloudSize(p.sizeBytes) : '', cloudAgo(p.updatedAt)].filter(Boolean);
    return `<div class="sw-p-head">${glyph(p, 36)}<div><h3>${esc(p.name)}</h3><p>${esc(p.cloudMade ? 'Cloud-only project' : 'In PenEcho Cloud')}</p></div></div>
      <div class="sw-p-thumb empty">${ic('cloud', 22)}${esc(facts.length ? facts.join(' · ') : 'Opens on penecho.ai')}</div>
      <button type="button" class="btn primary sw-go" data-act="open-cloud-project" data-key="${esc(p.key)}">Open on penecho.ai</button>`;
  }
  if (p.missing) return `<div class="sw-p-head">${glyph(p, 36)}<div><h3>${esc(p.name)}</h3><p>Folder not found</p></div></div>
    <code class="sw-p-path" title="${esc(p.docsPath)}">${esc(p.docsPath)}</code>
    <div class="sw-p-fix"><button type="button" class="btn primary" data-act="sw-relocate" data-p="${esc(p.id)}">Choose its new place</button><button type="button" class="btn" data-act="sw-forget" data-p="${esc(p.id)}">Remove from this list</button></div>`;
  const url = p.thumb ? `/api/lines/projects/${encodeURIComponent(p.id)}/file?path=${encodeURIComponent(p.thumb)}` : '';
  return `<div class="sw-p-head">${glyph(p, 36)}<div><h3>${esc(p.name)}</h3><p>${esc(statusLine(p))}</p></div></div>
    <code class="sw-p-path" title="${esc(p.docsPath)}">${esc(p.docsPath)}</code>
    ${(p.lines?.length || p.landed?.length) ? `<div class="sw-p-map">${miniMap(p)}</div>` : url ? `<div class="sw-p-thumb"><div class="ft ft-img"><img src="${esc(url)}" alt=""></div></div>` : `<div class="sw-p-thumb empty">${ic('spark', 22)}Ready for its first request</div>`}
    ${p.lines?.length ? `<ul class="sw-p-lines">${p.lines.slice(0, 4).map(l => `<li>${stateChip(lineState(l), l)}<span>${esc(l.title)}</span></li>`).join('')}</ul>` : ''}
    <button type="button" class="btn primary sw-go" data-act="sw-open" data-p="${esc(p.id)}">Open ${esc(p.name)}</button>
    ${p.myCanvases || p.quickLines ? '' : `<button type="button" class="ghost tiny-g sw-forget" data-act="sw-forget" data-p="${esc(p.id)}">Remove from this list</button>`}`;
}
async function openSwitcher() {
  const host = $('#switcher'); host.hidden = false; SW.i = 0; SW.returnTo = document.activeElement;
  renderSwitcher();
  $('#swList .sw-row.on .sw-open')?.focus();
  loadProjects().then(renderSwitcher).catch(() => {});
}
function closeSwitcher() { const h = $('#switcher'); if (!h || h.hidden) return; h.hidden = true; SW.returnTo?.focus?.(); }
// `fresh` is for a caller that has just changed something in that project and opens it to show the change.
async function switchProject(id, { view, route:wanted, fresh = false } = {}) {
  // Beside a Canvas the rail only says where to go. The Canvas page saves its Canvas and the project opens there, read once, not here first.
  if (EMBED?.rail) {
    const route = wanted || (view ? { view } : lastProjectRoute(id)), was = S.cur;
    railGoing(id);
    api(`${pathFor(id)}?opened=1`, { method:'PATCH', body:{ opened:true } }).catch(() => {});
    S.cur = id;
    try { embedTell({ leave:`/projects.html#${routeToHash(route)}` }); } finally { S.cur = was; }
    return;
  }
  const transition = ++navigationTransition;
  if (typeof window !== 'undefined' && window.PenEchoCanvasShell?.active) {
    railGoing(id);
    const closed = await window.PenEchoCanvasShell.close({ refresh:false });
    if (transition !== navigationTransition) return;
    if (!closed) { railGoing(null); return; }
  }
  const saved = saveOpenEdit();
  if (saved !== true && !await saved) return;
  if (transition !== navigationTransition) return;
  captureProjectPosition(); rememberProjectRoute();
  let route = wanted || (view ? { view } : lastProjectRoute(id));
  if (route.view === 'line' && typeof savedId === 'function') {
    const settledLine = route.line ? savedId(route.line) : route.line;
    const settledStep = route.step ? savedId(route.step) : route.step;
    if (settledLine !== route.line || settledStep !== route.step) {
      route = { ...route, line:settledLine, ...(settledStep ? { step:settledStep } : {}) };
    }
  }
  const position = view && !wanted ? null : projectPosition(id, route);
  const missingLine = route.view === 'line' && Boolean(route.line) && Boolean(S.data[id]) && !lineById(S.data[id], route.line)
    && (typeof canResolveMissingLine !== 'function' || canResolveMissingLine(S.data[id], route.line));
  const known = !fresh && Boolean(S.data[id]) && !missingLine;
  const projectChanged = id !== S.cur;
  const switchSeq = ++S.switchSeq;
  S.switchController?.abort();
  const controller = S.switchController = typeof AbortController === 'function' ? new AbortController() : null;
  const current = () => switchSeq === S.switchSeq && S.cur === id;
  const launch = S.qsLaunch;
  if (!known && launch?.projectId === id && !launch.deferred && route.view === 'line' && route.line && typeof loadActivity === 'function') {
    void loadActivity({ id }, { slug:route.line }).catch(() => false);
  }
  if (projectChanged) S.panelPopped = false;
  S.cur = id; S.plan = []; S.next = null;
  S.panelShut = position?.panelShut ? route.line : null;
  S.lineFilter = projectLineFilter(id, route);
  if (known) boxUrls(project());
  if (!S.tabs.includes(id)) S.tabs.push(id);
  rememberTabs();
  const s = summaryOf(id); if (s) s.lastOpenedAt = Date.now();
  api(`${pathFor(id)}?opened=1`, { method:'PATCH', body:{ opened:true } }).catch(() => {});
  // The switch request already includes the route's parts. Don't start a second state read in renderPage.
  S.loadingProject = known ? null : id;
  S.switchRoute = route;
  try { go(route, { savedEdit:true, keepDocTrail:true, projectChanged, read:true }); }
  finally { S.switchRoute = null; }
  if (known) restoreProjectPosition(position);
  const opened = navigationTransition;
  const refresh = async () => {
    let changed;
    try {
      changed = await loadState(id, { force:Boolean(fresh || missingLine), route, signal:controller?.signal, switchSeq }).finally(() => {
        // Back may have changed S.cur without superseding this request.
        if (switchSeq === S.switchSeq && S.loadingProject === id) S.loadingProject = null;
      });
    } catch (error) {
      if (!current() || error?.name === 'AbortError' || error?.aborted) return;
      if (!known) render();
      toast(error.message);
      if (error.status === 410) { await loadProjects().catch(() => {}); if (!current()) return; openSwitcher(); SW.i = Math.max(0, SW.list.findIndex(x => x.id === id)); renderSwitcher(); }
      return;
    }
    if (!current() || !project()) return;
    // The project still owns the result even if the user chose a different tab or line.
    if (known) {
      if (changed) refreshAfterChange();
    } else {
      if (missingLine && route.view === 'line' && route.line && !lineById(project(), route.line) && typeof markMissingLineChecked === 'function') {
        markMissingLineChecked(project(), route.line);
      }
      boxUrls(project());
      render();
      readOpenedLine();
      if (typeof recordOpenedLine === 'function') recordOpenedLine();
      if (opened === navigationTransition) restoreProjectPosition(position);
    }
  };
  if (known) void refresh().catch(error => {
    if (current() && error?.name !== 'AbortError' && !error?.aborted) toast(error.message);
  });
  else await refresh();
}
function rememberTabs() { if (EMBED) return; try { localStorage.setItem('penecho-lines', JSON.stringify({ tabs:S.tabs, cur:S.cur, routes:S.routes })); } catch { /* Keep this visit's routes. */ } }
ACT['open-switcher'] = () => openSwitcher();
ACT['switch-project'] = el => {
  const s = summaryOf(el.dataset.p);
  if (s?.missing) { openSwitcher(); SW.i = Math.max(0, SW.list.indexOf(s)); renderSwitcher(); return; }
  // The project you were last in still opens from New project, or from anywhere but its home; on its home, clicking it resets filters to the default page. In the sidebar it also folds (railNameFolds).
  const folds = Boolean(s) && typeof railNameFolds === 'function' && railNameFolds(el);
  if (el.dataset.p === S.cur) {
    if (!S.data[S.cur]) { if (folds) railSetOpen(s, true); return switchProject(S.cur, { view:'home' }); }
    const onCanvas = typeof window !== 'undefined' && window.PenEchoCanvasShell?.active;
    if (onCanvas || S.newPage || S.quickStart || S.shelfPage || S.route.view !== 'home') { if (folds) railSetOpen(s, true); go({ view:'home' }); }
    else { if (folds) railSetOpen(s, !railIsOpen(s)); if (typeof resetHomeFilters === 'function') resetHomeFilters(); }
    return;
  }
  if (folds) railSetOpen(s, true);
  switchProject(el.dataset.p);
};
// New project is a page: what a project and its lines are, a picture of it, then the form. The empty Canvas links here.
ACT['new-project'] = () => { closeSwitcher(); location.hash = 'new'; };
// Archived projects are a tab of Settings. A row opens the project; Restore puts it back in the sidebar.
ACT['open-archived'] = () => openSettings('archived');
function archivedProjectsHTML() {
  const shelf = S.projects.filter(p => p.archived).sort((a, b) => (b.archivedAt || 0) - (a.archivedAt || 0));
  return `<div class="shelf-page sys-archived">
    ${shelf.length ? `<div class="shelf-list">${shelf.map(p => `<div class="shelf-row">
      <button type="button" class="shelf-open" data-act="switch-project" data-p="${esc(p.id)}">${glyph(p, 30)}<span class="shelf-text"><strong>${esc(p.name)}</strong><code title="${esc(p.docsPath)}">${esc(homeShort(p.docsPath))}</code></span>${p.archivedAt ? `<time>${esc(dayWhen(p.archivedAt))}</time>` : ''}</button>
      <button type="button" class="btn sm" data-act="shelf-restore" data-p="${esc(p.id)}">Restore</button>
      <button type="button" class="ghost tiny-g shelf-delete" data-act="shelf-delete" data-p="${esc(p.id)}" title="Delete ${esc(p.name)}" aria-label="Delete ${esc(p.name)}">${ic('trash', 15)}</button>
    </div>`).join('')}</div>` : '<p class="empty-line">Nothing archived.</p>'}
  </div>`;
}
// Delete takes an archived project out of PenEcho for good. Your folders stay; an example's, which PenEcho made, go with it.
ACT['shelf-delete'] = el => {
  const s = summaryOf(el.dataset.p); if (!s) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'line-command-dialog';
  dialog.setAttribute('aria-labelledby', 'shelfDeleteTitle');
  dialog.innerHTML = `<form><h2 id="shelfDeleteTitle">Delete project?</h2><p><strong>${esc(s.name)}</strong> will leave PenEcho for good. This cannot be undone.</p><p>${s.example ? 'Its example folders, which PenEcho made, are deleted too.' : `Its folders stay where they are: <code>${esc(homeShort(s.docsPath))}</code>${s.code && s.code !== s.docsPath ? ` and <code>${esc(homeShort(s.code))}</code>` : ''}.`}</p><p class="command-error" role="alert" hidden></p><footer><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn danger">Delete project</button></footer></form>`;
  document.body.append(dialog);
  dialog.addEventListener('close', () => { dialog.remove(); if (el.isConnected) el.focus(); });
  $('[data-cancel]', dialog).onclick = () => dialog.close();
  $('form', dialog).onsubmit = async e => {
    e.preventDefault(); const submit = $('button[type="submit"]', dialog); submit.disabled = true;
    try {
      await api(pathFor(s.id), { method:'DELETE' });
      dialog.close();
      S.tabs = S.tabs.filter(x => x !== s.id); delete S.data[s.id]; rememberTabs();
      if (S.cur === s.id) S.cur = S.projects.find(x => !x.archived && !x.missing && x.id !== s.id)?.id || null;
      await loadProjects();
      render();
      toast(`Deleted ${s.name}`);
    } catch (error) { const message = $('.command-error', dialog); message.hidden = false; message.textContent = error.message; submit.disabled = false; }
  };
  dialog.showModal();
  $('[data-cancel]', dialog).focus();
};
ACT['shelf-restore'] = async el => {
  const s = summaryOf(el.dataset.p); if (!s) return;
  el.disabled = true;
  try {
    await api(pathFor(s.id), { method:'PATCH', body:{ archived:false } });
    await loadProjects();
    if (s.id === S.cur) await loadState(s.id, { force:true });
    render();
    toast(`Restored ${s.name}`, { label:'Open', fn:() => switchProject(s.id, { fresh:true }) });
  } catch (error) { toast(error.message); el.disabled = false; }
};
// The agents on this computer while they are checked, then which can run, which need a fix and which are not installed.
function npAgentState(a) {
  const found = S.agentCheck?.agents?.find(x => x.id === a.id);
  if (canCheckAgents() && (S.agentChecking || (!S.agentCheck && !S.agentCheckError))) return 'checking';
  if (found) return found.state === 'ready' ? 'ready' : found.state === 'problem' ? 'fix' : 'off';
  return a.available ? 'ready' : 'off';
}
ACT['np-recheck'] = async () => { const run = checkAgents({ fresh:true }); refreshEmptyAgents(); await run; refreshEmptyAgents(); };
// The architecture opens in PenEcho's picture viewer, in the window, rather than in a browser tab.
ACT['np-architecture'] = () => openLightbox(project(), { name:'PenEcho architecture', url:'lines/penecho-lines-architecture.svg' });
// The architecture shows how jobs and local folders work on this computer.
// The hosted page has its own form and benefits without the local workflow.
const newProjectHTML = () => `<div class="page np-page">
    <div class="np-grid">
      <header class="np-head">
        <h1 class="np-title">New project</h1>
        <p class="np-tagline">Not another AI agent. A better way to work with yours.</p>
      </header>
      <section class="np-gives">${PenEchoProjects.benefitsHTML(typeof linesLang === 'function' ? linesLang() : 'en', S.agents, { agentsRow:false, heading:false, orchestrator:!HOSTED, work:true })}</section>
      <div class="np-setup">
        <section class="np-card" aria-label="Create a project"><div id="startPanel"></div></section>
        ${HOSTED ? '' : `<button type="button" class="np-architecture" data-act="np-architecture" aria-haspopup="dialog">
          <img src="lines/penecho-lines-architecture.svg" width="1120" height="810" alt="PenEcho sends jobs directly to agents or through the Orchestrator. Agents work in the project folder and update the shared Markdown project docs.">
          <span>View architecture full size</span>
        </button>`}
      </div>
    </div>
  </div>`;
function mountNewProject() {
  // On penecho.ai a project needs only its name, and the examples are offered here to add one by one (each takes room in Cloud).
  const cloud = typeof hostedNewProject === 'function' ? hostedNewProject() : null;
  PenEchoProjects.mount($('#startPanel'), { lang:typeof linesLang === 'function' ? linesLang() : 'en', projects:S.projects, agents:S.agents, showExamples:Boolean(cloud), showTitle:false, showBenefits:false, ...(cloud || {}), onCreated:async made => {
    S.newPage = false;
    await openMade(made);
  } });
  const name = $('#startPanel [name=name]');
  // Keep the heading in view when the feature cards push the form below the fold.
  if (name && name.getBoundingClientRect().bottom <= $('#view').getBoundingClientRect().bottom) {
    name.focus({ preventScroll:true });
  }
}
ACT['sw-open'] = el => { const s = summaryOf(el.dataset.p); if (s?.missing) { SW.i = SW.list.indexOf(s); renderSwitcher(); return; } closeSwitcher(); switchProject(el.dataset.p); };
ACT['sw-relocate'] = el => {
  const s = summaryOf(el.dataset.p);
  closeSwitcher();
  pathForm({ title:'Docs folder', label:`Where ${s.name} keeps its files now`, value:s.docsPath, pick:'Choose the docs folder', onSave:async value => {
    await api(pathFor(s.id), { method:'PATCH', body:{ docsPath:value } });
    S.docs = {};
    await loadProjects();
    await switchProject(s.id);
  } });
};
ACT['sw-forget'] = async el => {
  const id = el.dataset.p, s = summaryOf(id), wasOpen = S.cur === id;
  try {
    await api(pathFor(id), { method:'DELETE' });
    S.tabs = S.tabs.filter(x => x !== id); delete S.data[id]; rememberTabs();
    await loadProjects();
    toast(`Removed ${s.name} from this list. Its folder is untouched.`);
    if (wasOpen) { const next = S.projects.find(x => !x.missing); S.cur = null; closeSwitcher(); if (next) await switchProject(next.id); else go({ view:'home' }); }
    else { renderRail(); renderSwitcher(); }
  } catch (error) { toast(error.message); }
};
ACT['sw-pin'] = async el => { const s = summaryOf(el.dataset.p); s.pinned = !s.pinned; renderSwitcher(); renderRail(); await api(pathFor(s.id), { method:'PATCH', body:{ pinned:s.pinned } }).catch(error => toast(error.message)); };
ACT['go-view'] = el => go({ view:el.dataset.view });
// The project bar's More (PE-478): secondary project views grouped with dividers (Insights & Context, Lifecycle, Configuration).
// Statistics stays on the bar for a local project with lines (including local My Canvases) while the bar has room for it (PE-431); otherwise it folds into More.
// Cloud projects (HOSTED, including Cloud My Canvases) do not show Statistics.
const statsOnBar = p => Boolean(statsAvailable(p) && allLines(p).length && !S.statsInMore);
const statsAvailable = p => Boolean(p && !HOSTED && (typeof viewHere !== 'function' || viewHere('stats')));
const canCreateKnowledgeTopic = projectData => Boolean(projectData && projectData.projectTopics !== false && !projectData.myCanvases && !projectData.quickLines && !HOSTED && S.thisComputer !== false);
const topicsViewAvailable = (projectData, hasWork = projectData && allLines(projectData).length > 0) => Boolean(projectData && projectData.projectTopics !== false && (hasWork || projectData.knowledge?.length || projectData.understanding || canCreateKnowledgeTopic(projectData)));
// The Orchestrator (PE-613) is on the bar too while there is room: on a computer, and on penecho.ai for a project that lives on one
// (it runs that computer's saved agents).
// On a computer it is hidden (hosted.js ORCH_PAGE): not on the bar, not under More.
const orchOnBar = p => Boolean(p && !p.quickLines && !(HOSTED && !HOSTED.onComputer) && !(p.myCanvases && !allLines(p).length) && !S.orchInMore && !(typeof orchPageHidden === 'function' && orchPageHidden()));
// Docs (PE-1619) is on the bar for a local project with knowledge to show, after Orchestrator. On penecho.ai it stays under More,
// where Memory was, and opens as the Memory page until that server has the /docs route.
const docsHere = p => Boolean(p && !p.quickLines && !(p.myCanvases && !allLines(p).length));
const docsOnBar = p => docsHere(p) && !HOSTED && !S.docsInMore;
const moreViewAllowed = k => (typeof viewHere !== 'function' || viewHere(k)) && !(HOSTED?.read && (k === 'settings' || k === 'deleted'));
function moreViewGroups() {
  const p = project(), bare = Boolean(p?.myCanvases && !allLines(p).length);
  const groups = bare ? [
    [['settings', 'Project settings', 'gear']],
  ] : [
    [
      ...(foldedOff('topics') && topicsViewAvailable(p) ? [['topics', 'Topics', 'navTopics']] : []),
      ...(foldedOff('files') ? [[p?.myCanvases ? 'canvases' : 'files', 'Canvases & files', 'navCanvases']] : []),
      ...(docsHere(p) && !docsOnBar(p) ? [['docs', 'Docs', 'navDocs']] : []),
      ...(orchOnBar(p) || p?.quickLines || (typeof orchPageHidden === 'function' && orchPageHidden()) ? [] : [['orchestrator', 'Orchestrator', 'orchestrate']]),
    ],
    [
      ...(statsAvailable(p) && !statsOnBar(p) ? [['stats', 'Statistics', 'navStats']] : []),
      ['vault', 'Vault', 'navVault'],
    ],
    [
      ['archive', 'Archive', 'navArchive'],
      ['deleted', 'Deleted', 'navDeleted'],
    ],
    [
      ['settings', p?.quickLines ? 'Quick Tasks settings' : 'Project settings', 'gear'],
    ],
  ];
  return groups.map(g => g.filter(([k]) => moreViewAllowed(k))).filter(g => g.length);
}
const moreViews = () => moreViewGroups().flat();
ACT['more-views'] = el => {
  if ($('#menu.more-views-menu')) { closeMenu(); return; }
  const pid = S.cur, view = S.route.view, nav = typeof navigationTransition === 'number' ? navigationTransition : 0;
  const items = moreViewGroups().flatMap((group, i) => [
    ...(i ? [{ sep:true }] : []),
    ...group.map(([k, label, icon]) => ({ label, icon, on:view === k || isFilesView(k) && isFilesView(view), fn:() => go({ view:k }) })),
  ]);
  openMenu(el, items, {
    className:'more-views-menu',
    resolveAnchor:() => {
      if (S.cur !== pid || S.route.view !== view || S.newPage || S.shelfPage) return null;
      if (typeof navigationTransition === 'number' && navigationTransition !== nav) return null;
      return el.isConnected ? el : $('#projbar [data-act="more-views"]');
    },
  });
};
const welcomeHTML = () => `<div class="page empty-page welcome-page"><div class="empty-inner" id="welcomePanel"></div></div>`;
function mountWelcome() {
  // On penecho.ai the welcome page makes its project and examples in Cloud too, as the New project page does (PE-2691).
  const cloud = typeof hostedNewProject === 'function' ? hostedNewProject() : null;
  PenEchoProjects.mount($('#welcomePanel'), { lang:typeof linesLang === 'function' ? linesLang() : 'en', projects:S.projects, agents:S.agents, showModel:true, ...(cloud || {}), onExample:async made => { await loadProjects(); await switchProject(made.id); }, onCreated:openMade });
}

// A warning closes like the Needs you strip, and a different warning for the same line still shows.
const warningMark = w => needMark({ kind:'deletion', step:w.slug, words:w.message });
const lineWarningsHTML = p => (p.deletionWarnings || []).filter(w => !needIsHidden(`${p.id}:warnings`, warningMark(w))).map(w => `<p class="deletion-warning" role="alert"><span>${esc(w.slug)}: ${esc(w.message)} Original: <code>${esc(w.original)}</code>. Recovery: <code>${esc(w.recovery)}</code>.</span><button type="button" class="need-close" data-act="warning-close" data-mark="${esc(warningMark(w))}" aria-label="Close" title="Close">${ic('x', 15)}</button></p>`).join('');
ACT['warning-close'] = el => {
  const p = project(), host = $('#lineWarnings');
  if (!p || !host) return;
  hideNeedMark(`${p.id}:warnings`, el.dataset.mark, (p.deletionWarnings || []).map(warningMark));
  host.innerHTML = host.dataset.h = lineWarningsHTML(p);
};
